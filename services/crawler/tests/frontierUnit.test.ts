import { describe, expect, it } from 'vitest';
import {
  buildFrontierKeys,
  computeBackoffMs,
  computePriorityScore,
  extractDomain,
} from '../src/frontier/index.js';
import {
  CLAIM_NEXT_URL_LUA,
  COMPLETE_URL_LUA,
  DISCOVER_URL_LUA,
  FAIL_URL_LUA,
  RECOVER_EXPIRED_LEASES_LUA,
  RENEW_LEASE_LUA,
} from '../src/frontier/luaScripts.js';

describe('buildFrontierKeys', () => {
  it('uses default prefix when omitted', () => {
    const keys = buildFrontierKeys();
    expect(keys).toEqual({
      dedup: 'frontier:dedup',
      pending: 'frontier:pending',
      processing: 'frontier:processing',
      retry: 'frontier:retry',
      completed: 'frontier:completed',
      failed: 'frontier:failed',
      dlq: 'frontier:dlq',
      domainNextAllowed: 'frontier:domain:next_allowed',
      domainInflight: 'frontier:domain:inflight',
      workers: 'frontier:workers',
      meta: 'frontier:meta',
      seq: 'frontier:seq',
    });
  });

  it('strips trailing colons from custom prefixes', () => {
    const keys = buildFrontierKeys('crawl:site1:');
    expect(keys.pending).toBe('crawl:site1:pending');
    expect(keys.domainNextAllowed).toBe('crawl:site1:domain:next_allowed');
  });
});

describe('frontier policy helpers', () => {
  it('orders lower priority values first and breaks ties by sequence', () => {
    const highPrioFirst = computePriorityScore(0, 1);
    const highPrioSecond = computePriorityScore(0, 2);
    const lowPrioFirst = computePriorityScore(1, 1);

    expect(highPrioFirst).toBeLessThan(highPrioSecond);
    expect(highPrioSecond).toBeLessThan(lowPrioFirst);
  });

  it('computes bounded exponential backoff with jitter', () => {
    expect(computeBackoffMs(1, 1000, 10000, 0)).toBe(1000);
    expect(computeBackoffMs(2, 1000, 10000, 0)).toBe(2000);
    expect(computeBackoffMs(3, 1000, 10000, 0)).toBe(4000);
    expect(computeBackoffMs(5, 1000, 10000, 0)).toBe(10000);

    const minJitter = computeBackoffMs(2, 1000, 10000, 0.2, () => 0);
    const maxJitter = computeBackoffMs(2, 1000, 10000, 0.2, () => 1);
    expect(minJitter).toBe(1600);
    expect(maxJitter).toBe(2400);
  });

  it('extracts lowercase hostnames from normalized URLs', () => {
    expect(extractDomain('https://DOCS.React.dev/learn')).toBe('docs.react.dev');
  });

  it('exports non-empty Lua scripts for all atomic frontier transitions', () => {
    for (const script of [
      DISCOVER_URL_LUA,
      CLAIM_NEXT_URL_LUA,
      RENEW_LEASE_LUA,
      COMPLETE_URL_LUA,
      FAIL_URL_LUA,
      RECOVER_EXPIRED_LEASES_LUA,
    ]) {
      expect(script.trim().length).toBeGreaterThan(20);
    }
  });
});
