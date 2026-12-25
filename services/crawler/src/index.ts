import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import { createLogger, loadConfig } from '@crawlscope/config';
import { RedisUrlFrontier } from './frontier/index.js';
import { CrawlWorker, WorkerRegistry } from './worker/index.js';

const config = loadConfig();
const workerId = process.env.WORKER_ID || `worker-${crypto.randomBytes(3).toString('hex')}`;
const logger = createLogger(`crawler:${workerId}`, config.logLevel);

const redis = new Redis({
  host: config.redis.host,
  port: config.redis.port,
  maxRetriesPerRequest: 3,
});

const prefix = process.env.FRONTIER_PREFIX || 'frontier';
const leaseDurationMs = Number.parseInt(process.env.CRAWL_LEASE_MS || '30000', 10);
const domainDelayMs = Number.parseInt(process.env.CRAWL_DOMAIN_DELAY_MS || '1000', 10);
const maxConcurrencyPerDomain = Number.parseInt(
  process.env.CRAWL_DOMAIN_CONCURRENCY || '2',
  10
);
const workerConcurrency = Number.parseInt(process.env.CRAWL_WORKER_CONCURRENCY || '4', 10);
const maxDepth = Number.parseInt(process.env.CRAWL_MAX_DEPTH || '3', 10);
const allowedDomains = (process.env.CRAWL_ALLOWED_DOMAINS || '')
  .split(',')
  .map((d) => d.trim())
  .filter(Boolean);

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
  allowedDomains: allowedDomains.length > 0 ? allowedDomains : undefined,
  respectRobotsTxt: process.env.CRAWL_RESPECT_ROBOTS !== 'false',
  leaseRenewIntervalMs: Math.max(1000, Math.floor(leaseDurationMs / 3)),
  registry,
  onPageCrawled: (page) => {
    logger.info('Crawled page', {
      url: page.finalUrl,
      depth: page.depth,
      status: page.status,
      title: page.title,
      linksFound: page.links.length,
      durationMs: page.durationMs,
    });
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
  logger.info('Worker started', {
    redisPing: pong,
    concurrency: workerConcurrency,
    maxConcurrencyPerDomain,
    domainDelayMs,
    maxDepth,
  });
  await worker.start();
}

main().catch((err) => {
  logger.error('Fatal worker startup error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
