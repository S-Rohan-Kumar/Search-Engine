import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisUrlFrontier } from '../src/frontier/index.js';
import { CrawlJobQueue, CrawlWorker, WorkerRegistry } from '../src/worker/index.js';

let redis: Redis;
let bullConnection: Redis;
let server: http.Server;
let baseUrl: string;
let prefix: string;
let activeRequests = 0;
let peakConcurrentRequests = 0;

beforeAll(async () => {
  const redisHost = process.env.REDIS_HOST || 'localhost';
  const redisPort = Number.parseInt(process.env.REDIS_PORT || '6379', 10);

  redis = new Redis({
    host: redisHost,
    port: redisPort,
    maxRetriesPerRequest: 2,
    lazyConnect: true,
  });
  await redis.connect();

  bullConnection = new Redis({
    host: redisHost,
    port: redisPort,
    maxRetriesPerRequest: null,
    lazyConnect: true,
  });
  await bullConnection.connect();

  server = http.createServer((req, res) => {
    activeRequests++;
    if (activeRequests > peakConcurrentRequests) {
      peakConcurrentRequests = activeRequests;
    }

    const reqPath = req.url ?? '/';
    setTimeout(() => {
      activeRequests--;
      if (reqPath === '/seed') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          '<html><head><title>Seed</title></head><body><a href="/1">1</a><a href="/2">2</a><a href="/3">3</a><a href="/4">4</a></body></html>'
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<html><head><title>Page ${reqPath}</title></head><body>Body</body></html>`);
    }, 60);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

beforeEach(() => {
  prefix = `test:worker:${crypto.randomUUID()}`;
  peakConcurrentRequests = 0;
});

afterAll(async () => {
  const keys = await redis.keys('test:worker:*');
  const bullKeys = await redis.keys('bull:test-worker-*');
  const allKeys = [...keys, ...bullKeys];
  if (allKeys.length > 0) {
    await redis.del(...allKeys);
  }
  await Promise.all([
    redis.quit(),
    bullConnection.quit(),
    new Promise<void>((resolve) => server.close(() => resolve())),
  ]);
});

async function waitUntil(predicate: () => Promise<boolean> | boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Concurrent CrawlWorker & BullMQ integration', () => {
  it('coordinates multiple workers, enforces domain concurrency, and recovers crashed leases', async () => {
    const frontier = new RedisUrlFrontier(redis, {
      prefix,
      leaseDurationMs: 200,
      domainDelayMs: 0,
      maxConcurrencyPerDomain: 2,
      defaultMaxRetries: 2,
    });
    const registry = new WorkerRegistry(redis, frontier.getKeys().workers);

    await frontier.discover({ url: `${baseUrl}/crashed-page` });
    const crashedClaim = await frontier.claimNext('dead-worker');
    expect(crashedClaim).not.toBeNull();
    expect(await frontier.getDomainInflight('127.0.0.1')).toBe(1);

    const queueName = `${prefix.replace(/:/g, '-')}-jobs`;
    const queue = new CrawlJobQueue(bullConnection, frontier, queueName);
    await queue.enqueueSeed({
      seedUrls: [`${baseUrl}/seed`],
      allowedDomains: ['127.0.0.1'],
    });

    await waitUntil(async () => {
      const stats = await frontier.getStats();
      return stats.pending >= 1;
    });

    const crawledUrls: string[] = [];
    const workers = [1, 2, 3].map(
      (i) =>
        new CrawlWorker(frontier, {
          workerId: `w-${i}`,
          concurrency: 2,
          pollIntervalMs: 20,
          leaseRenewIntervalMs: 80,
          recoverIntervalMs: 80,
          heartbeatIntervalMs: 100,
          maxDepth: 1,
          allowedDomains: ['127.0.0.1'],
          fetchOptions: { allowPrivateNetwork: true },
          registry,
          onPageCrawled: (page) => {
            crawledUrls.push(page.finalUrl);
          },
        })
    );

    await Promise.all(workers.map((w) => w.start()));

    await waitUntil(async () => {
      const stats = await frontier.getStats();
      return stats.completed === 6 && stats.pending === 0 && stats.processing === 0;
    });

    expect(peakConcurrentRequests).toBeLessThanOrEqual(2);
    expect(new Set(crawledUrls).size).toBe(6);
    expect(await frontier.getDomainInflight('127.0.0.1')).toBe(0);

    await Promise.all(workers.map((w) => w.stop()));
    await queue.close();
  }, 15000);
});
