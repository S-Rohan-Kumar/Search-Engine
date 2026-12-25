import crypto from 'node:crypto';
import type { Redis } from 'ioredis';
import { isAllowedDomain, normalizeUrl } from '../url.js';
import { buildFrontierKeys, type FrontierKeys } from './keys.js';
import {
  CLAIM_NEXT_URL_LUA,
  COMPLETE_URL_LUA,
  DISCOVER_URL_LUA,
  FAIL_URL_LUA,
  RECOVER_EXPIRED_LEASES_LUA,
  RENEW_LEASE_LUA,
} from './luaScripts.js';
import { computeBackoffMs, extractDomain } from './policy.js';

export type FrontierStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'RETRY_WAIT'
  | 'COMPLETED'
  | 'FAILED';

export interface FrontierUrlRecord {
  url: string;
  domain: string;
  depth: number;
  priority: number;
  status: FrontierStatus;
  retryCount: number;
  maxRetries: number;
  discoveredFrom: string | null;
  workerId: string | null;
  leaseToken: string | null;
  leaseExpiresAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface DiscoverUrlInput {
  url: string;
  baseUrl?: string;
  depth?: number;
  priority?: number;
  maxRetries?: number;
  discoveredFrom?: string;
  allowedDomains?: string[];
  includeSubdomains?: boolean;
}

export type DiscoverOutcome = 'ADDED' | 'DUPLICATE' | 'INVALID' | 'DISALLOWED';

export interface DiscoverResult {
  outcome: DiscoverOutcome;
  normalizedUrl: string | null;
}

export interface FrontierOptions {
  prefix?: string;
  leaseDurationMs?: number;
  domainDelayMs?: number;
  maxConcurrencyPerDomain?: number;
  defaultMaxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  jitterRatio?: number;
}

export interface FrontierStats {
  pending: number;
  processing: number;
  retryWait: number;
  completed: number;
  failed: number;
  dedup: number;
  dlq?: number;
}

export interface DeadLetterEntry {
  url: string;
  domain: string;
  retryCount: number;
  lastError: string;
  failedAt: number;
}

export interface RecoveredLease {
  url: string;
  status: 'PENDING' | 'FAILED';
  retryCount: number;
}

export type FailOutcome = 'RETRY_WAIT' | 'FAILED' | 'STALE_LEASE' | 'NOT_FOUND';

export interface FrontierClient {
  discover(input: DiscoverUrlInput, nowMs?: number): Promise<DiscoverResult>;
  claimNext(workerId: string, nowMs?: number): Promise<FrontierUrlRecord | null>;
  renewLease(url: string, leaseToken: string, nowMs?: number): Promise<boolean>;
  markCompleted(url: string, leaseToken: string, nowMs?: number): Promise<boolean>;
  markFailed(
    url: string,
    leaseToken: string,
    error: string,
    nowMs?: number
  ): Promise<FailOutcome>;
  recoverExpiredLeases(nowMs?: number, limit?: number): Promise<RecoveredLease[]>;
  getStats(): Promise<FrontierStats>;
}

type FrontierRedisClient = Redis & {
  frontierDiscover: (...args: Array<string | number>) => Promise<string>;
  frontierClaim: (...args: Array<string | number>) => Promise<string | null>;
  frontierRenew: (...args: Array<string | number>) => Promise<number>;
  frontierComplete: (...args: Array<string | number>) => Promise<number>;
  frontierFail: (...args: Array<string | number>) => Promise<string>;
  frontierRecover: (...args: Array<string | number>) => Promise<string>;
};

export class RedisUrlFrontier implements FrontierClient {
  private readonly redis: FrontierRedisClient;
  private readonly keys: FrontierKeys;
  private readonly leaseDurationMs: number;
  private readonly domainDelayMs: number;
  private readonly maxConcurrencyPerDomain: number;
  private readonly defaultMaxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly jitterRatio: number;

  constructor(redis: Redis, options: FrontierOptions = {}) {
    this.keys = buildFrontierKeys(options.prefix);
    this.leaseDurationMs = options.leaseDurationMs ?? 30000;
    this.domainDelayMs = options.domainDelayMs ?? 1000;
    this.maxConcurrencyPerDomain = options.maxConcurrencyPerDomain ?? 0;
    this.defaultMaxRetries = options.defaultMaxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 1000;
    this.maxBackoffMs = options.maxBackoffMs ?? 60000;
    this.jitterRatio = options.jitterRatio ?? 0.2;

    const client = redis as FrontierRedisClient;
    client.defineCommand('frontierDiscover', {
      numberOfKeys: 4,
      lua: DISCOVER_URL_LUA,
    });
    client.defineCommand('frontierClaim', {
      numberOfKeys: 7,
      lua: CLAIM_NEXT_URL_LUA,
    });
    client.defineCommand('frontierRenew', {
      numberOfKeys: 2,
      lua: RENEW_LEASE_LUA,
    });
    client.defineCommand('frontierComplete', {
      numberOfKeys: 4,
      lua: COMPLETE_URL_LUA,
    });
    client.defineCommand('frontierFail', {
      numberOfKeys: 6,
      lua: FAIL_URL_LUA,
    });
    client.defineCommand('frontierRecover', {
      numberOfKeys: 7,
      lua: RECOVER_EXPIRED_LEASES_LUA,
    });

    this.redis = client;
  }

  getKeys(): FrontierKeys {
    return { ...this.keys };
  }

  async discover(input: DiscoverUrlInput, nowMs = Date.now()): Promise<DiscoverResult> {
    const normalizedUrl = normalizeUrl(input.url, input.baseUrl);
    if (!normalizedUrl) {
      return { outcome: 'INVALID', normalizedUrl: null };
    }

    if (
      input.allowedDomains &&
      !isAllowedDomain(normalizedUrl, input.allowedDomains, input.includeSubdomains ?? false)
    ) {
      return { outcome: 'DISALLOWED', normalizedUrl };
    }

    const domain = extractDomain(normalizedUrl);
    const depth = input.depth ?? 0;
    const priority = input.priority ?? depth;
    const maxRetries = input.maxRetries ?? this.defaultMaxRetries;
    const discoveredFrom = input.discoveredFrom ?? '';

    const outcome = await this.redis.frontierDiscover(
      this.keys.dedup,
      this.keys.pending,
      this.keys.meta,
      this.keys.seq,
      normalizedUrl,
      domain,
      depth,
      priority,
      maxRetries,
      discoveredFrom,
      nowMs
    );

    return {
      outcome: outcome === 'ADDED' ? 'ADDED' : 'DUPLICATE',
      normalizedUrl,
    };
  }

  async discoverMany(inputs: DiscoverUrlInput[], nowMs = Date.now()): Promise<DiscoverResult[]> {
    const results: DiscoverResult[] = [];
    for (const input of inputs) {
      results.push(await this.discover(input, nowMs));
    }
    return results;
  }

  async claimNext(workerId: string, nowMs = Date.now()): Promise<FrontierUrlRecord | null> {
    const leaseToken = crypto.randomUUID();
    const raw = await this.redis.frontierClaim(
      this.keys.pending,
      this.keys.processing,
      this.keys.retry,
      this.keys.domainNextAllowed,
      this.keys.domainInflight,
      this.keys.meta,
      this.keys.seq,
      workerId,
      leaseToken,
      nowMs,
      this.leaseDurationMs,
      this.domainDelayMs,
      this.maxConcurrencyPerDomain
    );

    if (!raw) {
      return null;
    }

    return JSON.parse(raw) as FrontierUrlRecord;
  }

  async renewLease(url: string, leaseToken: string, nowMs = Date.now()): Promise<boolean> {
    const result = await this.redis.frontierRenew(
      this.keys.processing,
      this.keys.meta,
      url,
      leaseToken,
      nowMs,
      this.leaseDurationMs
    );
    return result === 1;
  }

  async markCompleted(url: string, leaseToken: string, nowMs = Date.now()): Promise<boolean> {
    const result = await this.redis.frontierComplete(
      this.keys.processing,
      this.keys.completed,
      this.keys.domainInflight,
      this.keys.meta,
      url,
      leaseToken,
      nowMs
    );
    return result === 1;
  }

  async markFailed(
    url: string,
    leaseToken: string,
    error: string,
    nowMs = Date.now()
  ): Promise<FailOutcome> {
    const current = await this.getMetadata(url);
    const nextRetry = (current?.retryCount ?? 0) + 1;
    const backoffMs = computeBackoffMs(
      nextRetry,
      this.baseBackoffMs,
      this.maxBackoffMs,
      this.jitterRatio
    );

    const outcome = await this.redis.frontierFail(
      this.keys.processing,
      this.keys.retry,
      this.keys.failed,
      this.keys.dlq,
      this.keys.domainInflight,
      this.keys.meta,
      url,
      leaseToken,
      error,
      nowMs,
      backoffMs
    );

    return outcome as FailOutcome;
  }

  async recoverExpiredLeases(nowMs = Date.now(), limit = 100): Promise<RecoveredLease[]> {
    const raw = await this.redis.frontierRecover(
      this.keys.processing,
      this.keys.pending,
      this.keys.failed,
      this.keys.dlq,
      this.keys.domainInflight,
      this.keys.meta,
      this.keys.seq,
      nowMs,
      limit
    );
    const parsed = JSON.parse(raw) as RecoveredLease[] | Record<string, never>;
    return Array.isArray(parsed) ? parsed : [];
  }

  async getDeadLetterEntries(): Promise<DeadLetterEntry[]> {
    const raw = await this.redis.hgetall(this.keys.dlq);
    return Object.values(raw).map((v) => JSON.parse(v) as DeadLetterEntry);
  }

  async getMetadata(url: string): Promise<FrontierUrlRecord | null> {
    const normalized = normalizeUrl(url) ?? url;
    const raw = await this.redis.hget(this.keys.meta, normalized);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as FrontierUrlRecord;
  }

  async getDomainInflight(domain: string): Promise<number> {
    const val = await this.redis.hget(this.keys.domainInflight, domain.toLowerCase());
    return val ? Number.parseInt(val, 10) : 0;
  }

  async getStats(): Promise<FrontierStats> {
    const [pending, processing, retryWait, completed, failed, dedup, dlq] = await Promise.all([
      this.redis.zcard(this.keys.pending),
      this.redis.zcard(this.keys.processing),
      this.redis.zcard(this.keys.retry),
      this.redis.scard(this.keys.completed),
      this.redis.scard(this.keys.failed),
      this.redis.scard(this.keys.dedup),
      this.redis.hlen(this.keys.dlq),
    ]);

    return { pending, processing, retryWait, completed, failed, dedup, dlq };
  }

  async clear(): Promise<void> {
    await this.redis.del(
      this.keys.dedup,
      this.keys.pending,
      this.keys.processing,
      this.keys.retry,
      this.keys.completed,
      this.keys.failed,
      this.keys.dlq,
      this.keys.domainNextAllowed,
      this.keys.domainInflight,
      this.keys.workers,
      this.keys.meta,
      this.keys.seq
    );
  }
}
