import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchPage } from '../src/fetcher.js';
import {
  isBlockedIp,
  isPathAllowedByRobots,
  parseRobotsTxt,
  resolveAndValidateHost,
  RobotsPolicyCache,
} from '../src/security/index.js';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>Internal</body></html>');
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

describe('SSRF protection', () => {
  it('blocks private, loopback, link-local, CGNAT, and IPv6 restricted addresses', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('10.12.0.5')).toBe(true);
    expect(isBlockedIp('172.16.0.1')).toBe(true);
    expect(isBlockedIp('172.31.255.254')).toBe(true);
    expect(isBlockedIp('192.168.1.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('100.64.0.1')).toBe(true);
    expect(isBlockedIp('0.0.0.0')).toBe(true);
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('fc00::1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
    expect(isBlockedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIp('93.184.216.34')).toBe(false);
    expect(isBlockedIp('8.8.8.8')).toBe(false);
  });

  it('rejects hostnames that resolve to internal IPs (DNS rebinding defense)', async () => {
    await expect(
      resolveAndValidateHost('rebind.example.com', {
        lookupFn: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '169.254.169.254', family: 4 },
        ],
      })
    ).rejects.toThrow(/SSRF blocked/);

    await expect(
      resolveAndValidateHost('localhost')
    ).rejects.toThrow(/SSRF blocked/);

    const safe = await resolveAndValidateHost('docs.example.com', {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(safe).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('blocks fetching loopback targets by default in fetchPage', async () => {
    const res = await fetchPage(baseUrl);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('ssrf_blocked');
    }
  });
});

describe('robots.txt parser and policy cache', () => {
  it('enforces longest-match Allow vs Disallow and specific user-agent precedence', () => {
    const robotsTxt = `
      User-agent: *
      Disallow: /private/
      Allow: /private/public-doc
      Crawl-delay: 2

      User-agent: CrawlScopeBot
      Disallow: /admin
      Allow: /admin/docs
    `;

    const rules = parseRobotsTxt(robotsTxt, 'CrawlScopeBot');
    expect(isPathAllowedByRobots(rules, 'https://example.com/admin/secret')).toBe(false);
    expect(isPathAllowedByRobots(rules, 'https://example.com/admin/docs/intro')).toBe(true);
    expect(isPathAllowedByRobots(rules, 'https://example.com/learn')).toBe(true);

    const wildcardRules = parseRobotsTxt(robotsTxt, 'OtherBot');
    expect(wildcardRules.crawlDelayMs).toBe(2000);
    expect(isPathAllowedByRobots(wildcardRules, 'https://example.com/private/secret')).toBe(false);
    expect(isPathAllowedByRobots(wildcardRules, 'https://example.com/private/public-doc')).toBe(true);
  });

  it('caches parsed robots.txt rules per origin', async () => {
    const cache = new RobotsPolicyCache(60000);
    let fetchCalls = 0;
    const fetcher = async () => {
      fetchCalls++;
      return 'User-agent: *\nDisallow: /blocked\n';
    };

    expect(await cache.isAllowed('https://example.com/open', fetcher, 1000)).toBe(true);
    expect(await cache.isAllowed('https://example.com/blocked/page', fetcher, 2000)).toBe(false);
    expect(fetchCalls).toBe(1);
  });
});
