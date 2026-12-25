import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisUrlFrontier } from '../src/frontier/index.js';

let redis: Redis;
let frontier: RedisUrlFrontier;
let prefix: string;

beforeAll(async () => {
  redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: Number.parseInt(process.env.REDIS_PORT || '6379', 10),
    maxRetriesPerRequest: 2,
    lazyConnect: true,
  });
  await redis.connect();
});

beforeEach(async () => {
  prefix = `test:frontier:${crypto.randomUUID()}`;
  frontier = new RedisUrlFrontier(redis, {
    prefix,
    leaseDurationMs: 5000,
    domainDelayMs: 0,
    defaultMaxRetries: 2,
    baseBackoffMs: 100,
    maxBackoffMs: 1000,
    jitterRatio: 0,
  });
});

afterAll(async () => {
  if (prefix) {
    const keys = await redis.keys('test:frontier:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  }
  await redis.quit();
});

describe('RedisUrlFrontier integration', () => {
  it('prevents duplicate discovery across equivalent normalized URLs', async () => {
    const first = await frontier.discover({ url: 'https://react.dev/learn/' });
    const second = await frontier.discover({ url: 'HTTPS://REACT.DEV:443/learn#hooks' });
    const invalid = await frontier.discover({ url: 'javascript:void(0)' });
    const disallowed = await frontier.discover({
      url: 'https://evil.com/page',
      allowedDomains: ['react.dev'],
    });

    expect(first).toEqual({ outcome: 'ADDED', normalizedUrl: 'https://react.dev/learn' });
    expect(second).toEqual({ outcome: 'DUPLICATE', normalizedUrl: 'https://react.dev/learn' });
    expect(invalid).toEqual({ outcome: 'INVALID', normalizedUrl: null });
    expect(disallowed).toEqual({
      outcome: 'DISALLOWED',
      normalizedUrl: 'https://evil.com/page',
    });

    const stats = await frontier.getStats();
    expect(stats.pending).toBe(1);
    expect(stats.dedup).toBe(1);
  });

  it('persists pending URLs across frontier instances and respects priority and FIFO order', async () => {
    const t0 = 10000;
    await frontier.discover({ url: 'https://react.dev/low-prio', depth: 2, priority: 2 }, t0);
    await frontier.discover({ url: 'https://react.dev/high-1', depth: 0, priority: 0 }, t0);
    await frontier.discover({ url: 'https://react.dev/high-2', depth: 0, priority: 0 }, t0);

    const restartedFrontier = new RedisUrlFrontier(redis, {
      prefix,
      leaseDurationMs: 5000,
      domainDelayMs: 0,
    });

    const first = await restartedFrontier.claimNext('worker-1', t0 + 10);
    const second = await restartedFrontier.claimNext('worker-1', t0 + 20);
    const third = await restartedFrontier.claimNext('worker-1', t0 + 30);
    const fourth = await restartedFrontier.claimNext('worker-1', t0 + 40);

    expect(first?.url).toBe('https://react.dev/high-1');
    expect(second?.url).toBe('https://react.dev/high-2');
    expect(third?.url).toBe('https://react.dev/low-prio');
    expect(fourth).toBeNull();
  });

  it('never allows two concurrent workers to claim the same URL', async () => {
    const totalUrls = 15;
    for (let i = 0; i < totalUrls; i++) {
      await frontier.discover({ url: `https://react.dev/page-${i}` });
    }

    const workers = Array.from({ length: 10 }, (_, idx) => `worker-${idx}`);
    const claimedUrls: string[] = [];

    for (let round = 0; round < 3; round++) {
      const batch = await Promise.all(
        workers.map((workerId) => frontier.claimNext(workerId))
      );
      for (const item of batch) {
        if (item) {
          claimedUrls.push(item.url);
        }
      }
    }

    expect(claimedUrls).toHaveLength(totalUrls);
    expect(new Set(claimedUrls).size).toBe(totalUrls);
  });

  it('enforces per-domain scheduling while allowing other domains to proceed', async () => {
    const politeFrontier = new RedisUrlFrontier(redis, {
      prefix,
      leaseDurationMs: 5000,
      domainDelayMs: 1000,
    });

    const t0 = 50000;
    await politeFrontier.discover({ url: 'https://react.dev/1', priority: 0 }, t0);
    await politeFrontier.discover({ url: 'https://react.dev/2', priority: 0 }, t0);
    await politeFrontier.discover({ url: 'https://nodejs.org/1', priority: 1 }, t0);

    const claim1 = await politeFrontier.claimNext('w1', t0);
    const claim2 = await politeFrontier.claimNext('w2', t0 + 200);
    const claim3TooEarly = await politeFrontier.claimNext('w3', t0 + 500);
    const claim3Ready = await politeFrontier.claimNext('w3', t0 + 1000);

    expect(claim1?.url).toBe('https://react.dev/1');
    expect(claim2?.url).toBe('https://nodejs.org/1');
    expect(claim3TooEarly).toBeNull();
    expect(claim3Ready?.url).toBe('https://react.dev/2');
  });

  it('recovers expired leases and rejects stale fencing tokens from crashed workers', async () => {
    const t0 = 100000;
    await frontier.discover({ url: 'https://react.dev/crash-test' }, t0);

    const deadClaim = await frontier.claimNext('worker-dead', t0);
    expect(deadClaim).not.toBeNull();

    const prematureRecover = await frontier.recoverExpiredLeases(t0 + 4999);
    expect(prematureRecover).toEqual([]);

    const recovered = await frontier.recoverExpiredLeases(t0 + 5000);
    expect(recovered).toEqual([
      { url: 'https://react.dev/crash-test', status: 'PENDING', retryCount: 1 },
    ]);

    const liveClaim = await frontier.claimNext('worker-live', t0 + 5001);
    expect(liveClaim).not.toBeNull();
    expect(liveClaim?.leaseToken).not.toBe(deadClaim?.leaseToken);

    const staleComplete = await frontier.markCompleted(
      deadClaim!.url,
      deadClaim!.leaseToken!,
      t0 + 5002
    );
    const staleRenew = await frontier.renewLease(
      deadClaim!.url,
      deadClaim!.leaseToken!,
      t0 + 5002
    );
    expect(staleComplete).toBe(false);
    expect(staleRenew).toBe(false);

    const validRenew = await frontier.renewLease(
      liveClaim!.url,
      liveClaim!.leaseToken!,
      t0 + 7000
    );
    expect(validRenew).toBe(true);

    const validComplete = await frontier.markCompleted(
      liveClaim!.url,
      liveClaim!.leaseToken!,
      t0 + 7100
    );
    expect(validComplete).toBe(true);

    const stats = await frontier.getStats();
    expect(stats.completed).toBe(1);
    expect(stats.processing).toBe(0);
    expect(stats.pending).toBe(0);
  });

  it('moves failed URLs through RETRY_WAIT with backoff and then to FAILED', async () => {
    const t0 = 200000;
    await frontier.discover({ url: 'https://react.dev/flaky', maxRetries: 2 }, t0);

    const c1 = await frontier.claimNext('w1', t0);
    const f1 = await frontier.markFailed(c1!.url, c1!.leaseToken!, 'HTTP 503', t0);
    expect(f1).toBe('RETRY_WAIT');

    expect(await frontier.claimNext('w1', t0 + 50)).toBeNull();

    const c2 = await frontier.claimNext('w1', t0 + 100);
    expect(c2?.retryCount).toBe(1);
    const f2 = await frontier.markFailed(c2!.url, c2!.leaseToken!, 'HTTP 503', t0 + 100);
    expect(f2).toBe('RETRY_WAIT');

    expect(await frontier.claimNext('w1', t0 + 250)).toBeNull();

    const c3 = await frontier.claimNext('w1', t0 + 300);
    expect(c3?.retryCount).toBe(2);
    const f3 = await frontier.markFailed(c3!.url, c3!.leaseToken!, 'HTTP 503', t0 + 300);
    expect(f3).toBe('FAILED');

    const stats = await frontier.getStats();
    expect(stats.failed).toBe(1);
    expect(stats.pending).toBe(0);
    expect(stats.retryWait).toBe(0);
  });
});
