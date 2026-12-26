import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import { createLogger, loadConfig } from '@crawlscope/config';
import {
  createPgPool,
  DocumentRepository,
  runMigrations,
  WebsiteRepository,
} from '@crawlscope/database';
import { processHtmlDocument } from '@crawlscope/indexer';
import { UrlStatus, type WebsiteConfig } from '@crawlscope/shared-types';
import { RedisUrlFrontier } from './frontier/index.js';
import { isAllowedDomain, normalizeUrl } from './url.js';
import { CrawlWorker, WorkerRegistry } from './worker/index.js';

const config = loadConfig();
const workerId = process.env.WORKER_ID || `worker-${crypto.randomBytes(3).toString('hex')}`;
const logger = createLogger(`crawler:${workerId}`, config.logLevel);

const redis = new Redis({
  host: config.redis.host,
  port: config.redis.port,
  maxRetriesPerRequest: 3,
});

redis.on('error', (err) => {
  logger.warn('Redis connection error', { error: err.message });
});

const pgPool = createPgPool();
const websiteRepo = new WebsiteRepository(pgPool);
const documentRepo = new DocumentRepository(pgPool);

const prefix = process.env.FRONTIER_PREFIX || 'frontier';
const leaseDurationMs = Number.parseInt(process.env.CRAWL_LEASE_MS || '30000', 10);
const domainDelayMs = Number.parseInt(process.env.CRAWL_DOMAIN_DELAY_MS || '1000', 10);
const maxConcurrencyPerDomain = Number.parseInt(
  process.env.CRAWL_DOMAIN_CONCURRENCY || '2',
  10
);
const workerConcurrency = Number.parseInt(process.env.CRAWL_WORKER_CONCURRENCY || '4', 10);
const maxDepth = Number.parseInt(process.env.CRAWL_MAX_DEPTH || '3', 10);
const maxPagesEnv = process.env.CRAWL_MAX_PAGES
  ? Number.parseInt(process.env.CRAWL_MAX_PAGES, 10)
  : undefined;
const envAllowedDomains = (process.env.CRAWL_ALLOWED_DOMAINS || '')
  .split(',')
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean);

let cachedWebsites: WebsiteConfig[] = [];
let lastWebsiteRefresh = 0;

async function refreshActiveWebsites(force = false): Promise<WebsiteConfig[]> {
  const now = Date.now();
  if (!force && now - lastWebsiteRefresh < 5000 && cachedWebsites.length > 0) {
    return cachedWebsites;
  }
  try {
    cachedWebsites = await websiteRepo.list(true);
    lastWebsiteRefresh = now;
  } catch (err) {
    logger.warn('Failed refreshing active websites from PostgreSQL', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return cachedWebsites;
}

function findMatchingWebsite(url: string, websites: WebsiteConfig[]): WebsiteConfig | undefined {
  return websites.find((site) => isAllowedDomain(url, site.allowedDomains, false));
}

const frontier = new RedisUrlFrontier(redis, {
  prefix,
  leaseDurationMs,
  domainDelayMs,
  maxConcurrencyPerDomain,
});

const registry = new WorkerRegistry(redis, frontier.getKeys().workers);

const worker = new CrawlWorker(frontier, {
  workerId,
  concurrency: workerConcurrency,
  maxDepth,
  maxPages: maxPagesEnv,
  getAllowedDomains: async () => {
    const sites = await refreshActiveWebsites();
    const fromDb = sites.flatMap((s) => s.allowedDomains.map((d) => d.trim().toLowerCase()));
    const combined = Array.from(new Set([...envAllowedDomains, ...fromDb]));
    return combined;
  },
  respectRobotsTxt: process.env.CRAWL_RESPECT_ROBOTS !== 'false',
  leaseRenewIntervalMs: Math.max(1000, Math.floor(leaseDurationMs / 3)),
  registry,
  onPageCrawled: async (page) => {
    const sites = await refreshActiveWebsites();
    const site = findMatchingWebsite(page.finalUrl, sites);

    if (site && page.html) {
      const processed = processHtmlDocument({
        url: page.finalUrl,
        html: page.html,
        httpStatus: page.status,
      });

      const normalizedUrl = normalizeUrl(page.finalUrl) ?? page.finalUrl;
      const saved = await documentRepo.saveDocument({
        websiteId: site.id,
        url: page.finalUrl,
        normalizedUrl,
        depth: page.depth,
        canonicalUrl: processed.canonicalUrl,
        title: processed.title,
        description: processed.description,
        headings: processed.headings,
        content: processed.content,
        links: processed.links,
        contentHash: processed.contentHash,
        simHash: processed.simHash,
        contentLength: processed.contentLength,
        wordCount: processed.wordCount,
        httpStatus: page.status,
        fetchedAt: processed.fetchedAt,
      });

      await documentRepo.recordCrawlAttempt({
        websiteId: site.id,
        url: page.finalUrl,
        normalizedUrl,
        depth: page.depth,
        status: UrlStatus.COMPLETED,
        workerId,
        httpStatus: page.status,
        durationMs: page.durationMs,
      });

      logger.info('Crawled and persisted page', {
        url: page.finalUrl,
        documentId: saved.documentId,
        outcome: saved.outcome,
        depth: page.depth,
        wordCount: processed.wordCount,
      });
      return;
    }

    logger.info('Crawled page', {
      url: page.finalUrl,
      depth: page.depth,
      status: page.status,
      title: page.title,
      linksFound: page.links.length,
      durationMs: page.durationMs,
    });
  },
  onPageFailed: async (failure) => {
    const sites = await refreshActiveWebsites();
    const site = findMatchingWebsite(failure.url, sites);
    if (!site) {
      return;
    }
    const normalizedUrl = normalizeUrl(failure.url) ?? failure.url;
    await documentRepo
      .recordCrawlAttempt({
        websiteId: site.id,
        url: failure.url,
        normalizedUrl,
        depth: failure.depth,
        status: UrlStatus.FAILED,
        workerId,
        httpStatus: failure.status ?? null,
        durationMs: failure.durationMs,
        error: `${failure.reason}: ${failure.error}`,
      })
      .catch(() => undefined);
  },
  onError: (err) => {
    logger.error('Worker error', {
      error: err instanceof Error ? err.message : String(err),
    });
  },
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('Shutting down worker', { signal });
  try {
    await worker.stop();
    await registry.remove(workerId);
    await redis.quit();
    await pgPool.end();
    logger.info('Worker stopped cleanly', { metrics: worker.getMetrics() });
    process.exit(0);
  } catch (err) {
    logger.error('Shutdown error', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

async function main() {
  const pong = await redis.ping();
  await runMigrations(pgPool).catch(() => undefined);
  const sites = await refreshActiveWebsites(true);
  logger.info('Worker started', {
    redisPing: pong,
    concurrency: workerConcurrency,
    maxConcurrencyPerDomain,
    domainDelayMs,
    maxDepth,
    activeWebsites: sites.length,
  });
  await worker.start();
}

main().catch((err) => {
  logger.error('Fatal worker startup error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
