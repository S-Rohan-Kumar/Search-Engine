import crypto from 'node:crypto';
import type { CrawledPage } from '../bfsCrawler.js';
import { extractPageData } from '../extractor.js';
import { fetchPage, type FetchFailureReason, type FetchOptions } from '../fetcher.js';
import type { FrontierClient, FrontierUrlRecord } from '../frontier/index.js';
import { RobotsPolicyCache } from '../security/index.js';
import { isAllowedDomain } from '../url.js';
import type { WorkerRegistry, WorkerState } from './workerRegistry.js';

export interface WorkerPageFailure {
  url: string;
  depth: number;
  status?: number;
  reason: FetchFailureReason;
  error: string;
  durationMs: number;
}

export interface CrawlWorkerOptions {
  workerId?: string;
  concurrency?: number;
  pollIntervalMs?: number;
  leaseRenewIntervalMs?: number;
  recoverIntervalMs?: number;
  heartbeatIntervalMs?: number;
  maxDepth?: number;
  maxPages?: number;
  allowedDomains?: string[];
  getAllowedDomains?: () => Promise<string[]> | string[];
  includeSubdomains?: boolean;
  respectRobotsTxt?: boolean;
  fetchOptions?: Omit<FetchOptions, 'allowedDomains' | 'includeSubdomains'>;
  registry?: WorkerRegistry;
  onPageCrawled?: (page: CrawledPage) => Promise<void> | void;
  onPageFailed?: (failure: WorkerPageFailure) => Promise<void> | void;
  onError?: (error: unknown) => void;
}

export interface CrawlWorkerMetrics {
  workerId: string;
  completedCount: number;
  failedCount: number;
  activeCount: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CrawlWorker {
  readonly workerId: string;
  private readonly frontier: FrontierClient;
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private readonly leaseRenewIntervalMs: number;
  private readonly recoverIntervalMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly maxDepth: number;
  private readonly maxPages?: number;
  private readonly allowedDomains?: string[];
  private readonly getAllowedDomains?: () => Promise<string[]> | string[];
  private readonly includeSubdomains: boolean;
  private readonly respectRobotsTxt: boolean;
  private readonly robotsCache: RobotsPolicyCache;
  private readonly fetchOptions: Omit<FetchOptions, 'allowedDomains' | 'includeSubdomains'>;
  private readonly registry?: WorkerRegistry;
  private readonly onPageCrawled?: (page: CrawledPage) => Promise<void> | void;
  private readonly onPageFailed?: (failure: WorkerPageFailure) => Promise<void> | void;
  private readonly onError?: (error: unknown) => void;

  private state: WorkerState = 'stopped';
  private startedAt = 0;
  private completedCount = 0;
  private failedCount = 0;
  private readonly inFlight = new Set<Promise<void>>();
  private loopPromise: Promise<void> | null = null;
  private recoverTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(frontier: FrontierClient, options: CrawlWorkerOptions = {}) {
    this.frontier = frontier;
    this.workerId = options.workerId ?? `worker-${crypto.randomBytes(3).toString('hex')}`;
    this.concurrency = Math.max(1, options.concurrency ?? 4);
    this.pollIntervalMs = options.pollIntervalMs ?? 150;
    this.leaseRenewIntervalMs = options.leaseRenewIntervalMs ?? 10000;
    this.recoverIntervalMs = options.recoverIntervalMs ?? 5000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 5000;
    this.maxDepth = options.maxDepth ?? 3;
    this.maxPages = options.maxPages;
    this.allowedDomains = options.allowedDomains;
    this.getAllowedDomains = options.getAllowedDomains;
    this.includeSubdomains = options.includeSubdomains ?? false;
    this.respectRobotsTxt = options.respectRobotsTxt ?? false;
    this.robotsCache = new RobotsPolicyCache(300000, options.fetchOptions?.userAgent ?? 'CrawlScopeBot');
    this.fetchOptions = options.fetchOptions ?? {};
    this.registry = options.registry;
    this.onPageCrawled = options.onPageCrawled;
    this.onPageFailed = options.onPageFailed;
    this.onError = options.onError;
  }

  getMetrics(): CrawlWorkerMetrics {
    return {
      workerId: this.workerId,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      activeCount: this.inFlight.size,
    };
  }

  async start(): Promise<void> {
    if (this.state === 'running') {
      return;
    }

    this.state = 'running';
    this.startedAt = Date.now();

    await this.sendHeartbeat();

    if (this.heartbeatIntervalMs > 0 && this.registry) {
      this.heartbeatTimer = setInterval(() => {
        void this.sendHeartbeat().catch((err) => this.reportError(err));
      }, this.heartbeatIntervalMs);
    }

    if (this.recoverIntervalMs > 0) {
      this.recoverTimer = setInterval(() => {
        void this.frontier.recoverExpiredLeases().catch((err) => this.reportError(err));
      }, this.recoverIntervalMs);
    }

    this.loopPromise = this.runLoop();
  }

  async stop(): Promise<void> {
    if (this.state === 'stopped') {
      return;
    }

    this.state = 'stopping';

    if (this.recoverTimer) {
      clearInterval(this.recoverTimer);
      this.recoverTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.loopPromise) {
      await this.loopPromise;
      this.loopPromise = null;
    }

    if (this.inFlight.size > 0) {
      await Promise.allSettled(Array.from(this.inFlight));
    }

    this.state = 'stopped';
    await this.sendHeartbeat();
  }

  private async runLoop(): Promise<void> {
    while (this.state === 'running') {
      if (this.inFlight.size >= this.concurrency) {
        await Promise.race(this.inFlight);
        continue;
      }

      if (this.maxPages !== undefined) {
        try {
          const stats = await this.frontier.getStats();
          if (stats.completed >= this.maxPages) {
            await sleep(this.pollIntervalMs);
            continue;
          }
        } catch (err) {
          this.reportError(err);
          await sleep(this.pollIntervalMs);
          continue;
        }
      }

      let claimed: FrontierUrlRecord | null = null;
      try {
        claimed = await this.frontier.claimNext(this.workerId);
      } catch (err) {
        this.reportError(err);
        await sleep(this.pollIntervalMs);
        continue;
      }

      if (!claimed || !claimed.leaseToken) {
        await sleep(this.pollIntervalMs);
        continue;
      }

      const task = this.processItem(claimed, claimed.leaseToken).finally(() => {
        this.inFlight.delete(task);
      });
      this.inFlight.add(task);
    }
  }

  private async processItem(record: FrontierUrlRecord, leaseToken: string): Promise<void> {
    let renewTimer: ReturnType<typeof setInterval> | null = null;

    if (this.leaseRenewIntervalMs > 0) {
      renewTimer = setInterval(() => {
        void this.frontier.renewLease(record.url, leaseToken).catch((err) => this.reportError(err));
      }, this.leaseRenewIntervalMs);
    }

    try {
      const activeAllowedDomains = this.getAllowedDomains
        ? await this.getAllowedDomains()
        : this.allowedDomains;

      if (
        activeAllowedDomains &&
        activeAllowedDomains.length > 0 &&
        !isAllowedDomain(record.url, activeAllowedDomains, this.includeSubdomains)
      ) {
        await this.frontier.markCompleted(record.url, leaseToken);
        return;
      }

      if (this.respectRobotsTxt) {
        const allowed = await this.robotsCache.isAllowed(record.url, async (robotsUrl) => {
          const res = await fetchPage(robotsUrl, {
            timeoutMs: this.fetchOptions.timeoutMs ?? 5000,
            maxBytes: 256 * 1024,
            allowPrivateNetwork: this.fetchOptions.allowPrivateNetwork,
            lookupFn: this.fetchOptions.lookupFn,
          });
          return res.ok ? res.html : null;
        });
        if (!allowed) {
          await this.frontier.markCompleted(record.url, leaseToken);
          return;
        }
      }

      const fetchResult = await fetchPage(record.url, {
        ...this.fetchOptions,
        allowedDomains: activeAllowedDomains,
        includeSubdomains: this.includeSubdomains,
      });

      if (!fetchResult.ok) {
        this.failedCount++;
        if (this.onPageFailed) {
          await this.onPageFailed({
            url: record.url,
            depth: record.depth,
            status: fetchResult.status,
            reason: fetchResult.reason,
            error: fetchResult.error,
            durationMs: fetchResult.durationMs,
          });
        }
        await this.frontier.markFailed(record.url, leaseToken, `${fetchResult.reason}: ${fetchResult.error}`);
        return;
      }

      const extracted = extractPageData(fetchResult.html, fetchResult.finalUrl);

      if (record.depth < this.maxDepth) {
        for (const link of extracted.links) {
          await this.frontier.discover({
            url: link,
            depth: record.depth + 1,
            priority: record.depth + 1,
            discoveredFrom: fetchResult.finalUrl,
            allowedDomains: activeAllowedDomains,
            includeSubdomains: this.includeSubdomains,
          });
        }
      }

      if (this.onPageCrawled) {
        await this.onPageCrawled({
          url: record.url,
          finalUrl: fetchResult.finalUrl,
          depth: record.depth,
          discoveredFrom: record.discoveredFrom ?? undefined,
          status: fetchResult.status,
          title: extracted.title,
          description: extracted.description,
          headings: extracted.headings,
          text: extracted.text,
          links: extracted.links,
          html: fetchResult.html,
          durationMs: fetchResult.durationMs,
        });
      }

      const completed = await this.frontier.markCompleted(record.url, leaseToken);
      if (completed) {
        this.completedCount++;
      }
    } catch (err) {
      this.failedCount++;
      const message = err instanceof Error ? err.message : String(err);
      await this.frontier.markFailed(record.url, leaseToken, message).catch((e) => this.reportError(e));
    } finally {
      if (renewTimer) {
        clearInterval(renewTimer);
      }
    }
  }

  private async sendHeartbeat(): Promise<void> {
    if (!this.registry) {
      return;
    }
    await this.registry.heartbeat({
      workerId: this.workerId,
      pid: process.pid,
      status: this.state,
      activeTasks: this.inFlight.size,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      startedAt: this.startedAt,
      lastHeartbeatAt: Date.now(),
    });
  }

  private reportError(err: unknown): void {
    if (this.onError) {
      this.onError(err);
    }
  }
}
