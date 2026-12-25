import path from 'node:path';
import { createLogger, loadConfig } from '@crawlscope/config';
import {
  AnalyticsRepository,
  CrawlJobRepository,
  DocumentRepository,
  runMigrations,
  WebsiteRepository,
} from '@crawlscope/database';
import { RedisUrlFrontier } from '@crawlscope/crawler/frontier';
import { WorkerRegistry } from '@crawlscope/crawler/worker';
import type { HealthStatus } from '@crawlscope/shared-types';
import { createApp } from './app.js';
import { dbPool } from './db.js';
import { redisClient } from './redis.js';
import { CppSearchClient } from './searchClient.js';

const config = loadConfig();
const logger = createLogger('api', config.logLevel);
const startTime = Date.now();

const searchBinary =
  process.env.SEARCH_SERVER_BIN ||
  path.resolve(process.cwd(), '../../services/search-engine/build/crawlscope_search_server.exe');
const indexDir =
  process.env.INDEX_DIR || path.resolve(process.cwd(), '../../.data/index');

const searchClient = new CppSearchClient(searchBinary, indexDir);
const frontier = new RedisUrlFrontier(redisClient, {
  prefix: process.env.FRONTIER_PREFIX || 'frontier',
});
const workerRegistry = new WorkerRegistry(redisClient, frontier.getKeys().workers);

async function checkHealth(): Promise<HealthStatus> {
  const health: HealthStatus = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    services: {
      postgres: { status: 'down' },
      redis: { status: 'down' },
    },
  };

  const pgStart = Date.now();
  try {
    await dbPool.query('SELECT 1');
    health.services.postgres = { status: 'up', latencyMs: Date.now() - pgStart };
  } catch (err) {
    health.services.postgres = {
      status: 'down',
      error: err instanceof Error ? err.message : String(err),
    };
    health.status = 'degraded';
  }

  const redisStart = Date.now();
  try {
    if (redisClient.status !== 'ready' && redisClient.status !== 'connecting') {
      await redisClient.connect();
    }
    const pong = await redisClient.ping();
    if (pong === 'PONG') {
      health.services.redis = { status: 'up', latencyMs: Date.now() - redisStart };
    } else {
      throw new Error(`Unexpected Redis response: ${pong}`);
    }
  } catch (err) {
    health.services.redis = {
      status: 'down',
      error: err instanceof Error ? err.message : String(err),
    };
    health.status = 'degraded';
  }

  if (health.services.postgres.status === 'down' && health.services.redis.status === 'down') {
    health.status = 'unhealthy';
  }

  return health;
}

const websiteRepo = new WebsiteRepository(dbPool);
const crawlJobRepo = new CrawlJobRepository(dbPool);
const documentRepo = new DocumentRepository(dbPool);
const analyticsRepo = new AnalyticsRepository(dbPool);

const app = createApp({
  checkHealth,
  websiteRepo,
  crawlJobRepo,
  documentRepo,
  analyticsRepo,
  frontier,
  workerRegistry,
  searchClient,
  adminApiKey: process.env.ADMIN_API_KEY || undefined,
  rateLimit: {
    windowMs: Number.parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
    maxRequests: Number.parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '120', 10),
  },
});

let syncingIndex = false;

async function syncPendingDocuments(): Promise<void> {
  if (syncingIndex) {
    return;
  }
  syncingIndex = true;
  try {
    const pending = await documentRepo.findPendingIndexDocuments(100);
    if (pending.length === 0) {
      return;
    }
    const docsWithUrls = await analyticsRepo.findDocumentContentsByIds(
      pending.map((d) => d.id)
    );
    const payload = pending.map((doc) => ({
      docId: doc.id,
      url: docsWithUrls.get(doc.id)?.url ?? doc.canonicalUrl ?? '',
      title: doc.title,
      content: doc.content,
      fetchedAt: Math.floor(doc.fetchedAt.getTime() / 1000),
      headings: doc.headings.join(' '),
    }));
    await searchClient.indexDocuments(payload);
    for (const doc of pending) {
      await documentRepo.markDocumentIndexed(doc.id);
    }
    logger.info('Auto-synced pending documents to C++ search index', {
      indexedCount: pending.length,
    });
  } catch (err) {
    logger.warn('Background index sync skipped', {
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    syncingIndex = false;
  }
}

async function bootstrap() {
  try {
    await runMigrations(dbPool);
  } catch (err) {
    logger.warn('Database migrations deferred because PostgreSQL is unavailable', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const syncTimer = setInterval(() => {
    void syncPendingDocuments();
  }, 5000);

  const server = app.listen(config.api.port, () => {
    logger.info('API server listening', {
      port: config.api.port,
      searchBinary,
      indexDir,
    });
  });

  const shutdown = async (signal: string) => {
    logger.info('Shutting down API server', { signal });
    clearInterval(syncTimer);
    server.close(async () => {
      await searchClient.close();
      await redisClient.quit().catch(() => undefined);
      await dbPool.end().catch(() => undefined);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
