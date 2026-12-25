import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import type {
  DiscoverResult,
  DiscoverUrlInput,
  FailOutcome,
  FrontierClient,
  FrontierStats,
  FrontierUrlRecord,
  RecoveredLease,
} from '../src/frontier/index.js';
import { normalizeUrl } from '../src/url.js';
import { CrawlWorker } from '../src/worker/index.js';

class InMemoryFrontier implements FrontierClient {
  private readonly dedup = new Set<string>();
  private readonly pending: FrontierUrlRecord[] = [];
  private readonly processing = new Map<string, FrontierUrlRecord>();
  private readonly completed = new Set<string>();
  private readonly failed = new Set<string>();
  readonly renewals: string[] = [];

  async discover(input: DiscoverUrlInput, nowMs = Date.now()): Promise<DiscoverResult> {
    const normalized = normalizeUrl(input.url, input.baseUrl);
    if (!normalized) {
      return { outcome: 'INVALID', normalizedUrl: null };
    }
    if (this.dedup.has(normalized)) {
      return { outcome: 'DUPLICATE', normalizedUrl: normalized };
    }
    this.dedup.add(normalized);
    this.pending.push({
      url: normalized,
      domain: new URL(normalized).hostname.toLowerCase(),
      depth: input.depth ?? 0,
      priority: input.priority ?? (input.depth ?? 0),
      status: 'PENDING',
      retryCount: 0,
      maxRetries: input.maxRetries ?? 1,
      discoveredFrom: input.discoveredFrom ?? null,
      workerId: null,
      leaseToken: null,
      leaseExpiresAt: null,
      lastError: null,
      createdAt: nowMs,
      updatedAt: nowMs,
    });
    return { outcome: 'ADDED', normalizedUrl: normalized };
  }

  async claimNext(workerId: string, nowMs = Date.now()): Promise<FrontierUrlRecord | null> {
    const next = this.pending.shift();
    if (!next) {
      return null;
    }
    const token = crypto.randomUUID();
    next.status = 'PROCESSING';
    next.workerId = workerId;
    next.leaseToken = token;
    next.leaseExpiresAt = nowMs + 5000;
    next.updatedAt = nowMs;
    this.processing.set(next.url, next);
    return { ...next };
  }

  async renewLease(url: string, leaseToken: string): Promise<boolean> {
    const rec = this.processing.get(url);
    if (!rec || rec.leaseToken !== leaseToken) {
      return false;
    }
    this.renewals.push(url);
    return true;
  }

  async markCompleted(url: string, leaseToken: string): Promise<boolean> {
    const rec = this.processing.get(url);
    if (!rec || rec.leaseToken !== leaseToken) {
      return false;
    }
    this.processing.delete(url);
    rec.status = 'COMPLETED';
    this.completed.add(url);
    return true;
  }

  async markFailed(url: string, leaseToken: string, error: string): Promise<FailOutcome> {
    const rec = this.processing.get(url);
    if (!rec || rec.leaseToken !== leaseToken) {
      return 'STALE_LEASE';
    }
    this.processing.delete(url);
    rec.retryCount += 1;
    rec.lastError = error;
    if (rec.retryCount <= rec.maxRetries) {
      rec.status = 'PENDING';
      this.pending.push(rec);
      return 'RETRY_WAIT';
    }
    rec.status = 'FAILED';
    this.failed.add(url);
    return 'FAILED';
  }

  async recoverExpiredLeases(): Promise<RecoveredLease[]> {
    return [];
  }

  async getStats(): Promise<FrontierStats> {
    return {
      pending: this.pending.length,
      processing: this.processing.size,
      retryWait: 0,
      completed: this.completed.size,
      failed: this.failed.size,
      dedup: this.dedup.size,
    };
  }
}

let server: http.Server;
let baseUrl: string;
let maxObservedConcurrentRequests = 0;
let activeServerRequests = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    activeServerRequests++;
    if (activeServerRequests > maxObservedConcurrentRequests) {
      maxObservedConcurrentRequests = activeServerRequests;
    }

    const reqPath = req.url ?? '/';
    const delay = reqPath === '/slow' ? 140 : 40;

    setTimeout(() => {
      activeServerRequests--;
      if (reqPath === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          '<html><head><title>Root</title></head><body><a href="/p1">1</a><a href="/p2">2</a><a href="/p3">3</a><a href="/fail">Fail</a></body></html>'
        );
        return;
      }
      if (reqPath === '/p1' || reqPath === '/p2' || reqPath === '/p3') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          `<html><head><title>${reqPath}</title></head><body><a href="/deep">Deep</a></body></html>`
        );
        return;
      }
      if (reqPath === '/deep' || reqPath === '/slow') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<html><head><title>${reqPath}</title></head><body>OK</body></html>`);
        return;
      }
      res.writeHead(500, { 'Content-Type': 'text/html' });
      res.end('Server error');
    }, delay);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

async function waitUntil(predicate: () => Promise<boolean> | boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('CrawlWorker unit', () => {
  it('fetches concurrently, discovers links within maxDepth, and tracks failures', async () => {
    maxObservedConcurrentRequests = 0;
    const frontier = new InMemoryFrontier();
    await frontier.discover({ url: `${baseUrl}/`, maxRetries: 1 });

    const crawledTitles: string[] = [];
    const worker = new CrawlWorker(frontier, {
      workerId: 'unit-w1',
      concurrency: 3,
      pollIntervalMs: 15,
      leaseRenewIntervalMs: 0,
      recoverIntervalMs: 0,
      heartbeatIntervalMs: 0,
      maxDepth: 1,
      allowedDomains: ['127.0.0.1'],
      fetchOptions: { allowPrivateNetwork: true },
      onPageCrawled: (page) => {
        crawledTitles.push(page.title);
      },
    });

    await worker.start();
    await waitUntil(async () => {
      const stats = await frontier.getStats();
      return stats.pending === 0 && stats.processing === 0 && stats.completed === 4 && stats.failed === 1;
    });
    await worker.stop();

    expect(maxObservedConcurrentRequests).toBeGreaterThanOrEqual(2);
    expect(crawledTitles.sort()).toEqual(['/p1', '/p2', '/p3', 'Root']);
  });

  it('renews leases for slow fetches and drains in-flight work on graceful stop', async () => {
    const frontier = new InMemoryFrontier();
    await frontier.discover({ url: `${baseUrl}/slow` });

    const worker = new CrawlWorker(frontier, {
      workerId: 'unit-w2',
      concurrency: 2,
      pollIntervalMs: 15,
      leaseRenewIntervalMs: 35,
      recoverIntervalMs: 0,
      heartbeatIntervalMs: 0,
      allowedDomains: ['127.0.0.1'],
      fetchOptions: { allowPrivateNetwork: true },
    });

    await worker.start();
    await waitUntil(async () => {
      const stats = await frontier.getStats();
      return stats.processing === 1;
    });

    await worker.stop();

    const statsAfterStop = await frontier.getStats();
    expect(statsAfterStop.completed).toBe(1);
    expect(statsAfterStop.processing).toBe(0);
    expect(frontier.renewals.length).toBeGreaterThanOrEqual(1);
  });
});
