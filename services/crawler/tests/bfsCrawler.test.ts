import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { runBfsCrawl } from '../src/bfsCrawler.js';

let server: http.Server;
let baseUrl: string;

const PAGES: Record<string, { status: number; contentType?: string; body: string }> = {
  '/': {
    status: 200,
    body: `
      <html>
        <head><title>Home</title></head>
        <body>
          <a href="/a">Page A</a>
          <a href="/b">Page B</a>
          <a href="/broken">Broken</a>
          <a href="https://external.example.com/out">External</a>
          <a href="/#fragment">Self Fragment</a>
        </body>
      </html>
    `,
  },
  '/a': {
    status: 200,
    body: `
      <html>
        <head><title>Page A</title></head>
        <body>
          <a href="/">Back Home</a>
          <a href="/c">Page C</a>
          <a href="/d">Page D</a>
        </body>
      </html>
    `,
  },
  '/b': {
    status: 200,
    body: `
      <html>
        <head><title>Page B</title></head>
        <body>
          <a href="/c">Page C Duplicate</a>
          <a href="/asset.json">JSON Asset</a>
        </body>
      </html>
    `,
  },
  '/c': {
    status: 200,
    body: `
      <html>
        <head><title>Page C</title></head>
        <body>
          <a href="/e">Page E</a>
        </body>
      </html>
    `,
  },
  '/d': {
    status: 200,
    body: '<html><head><title>Page D</title></head><body>Leaf D</body></html>',
  },
  '/e': {
    status: 200,
    body: '<html><head><title>Page E</title></head><body>Depth 3 E</body></html>',
  },
  '/broken': {
    status: 404,
    body: 'Not found',
  },
  '/asset.json': {
    status: 200,
    contentType: 'application/json',
    body: '{"ok":true}',
  },
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const reqPath = req.url ?? '/';
    const entry = PAGES[reqPath];
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('Not Found');
      return;
    }
    res.writeHead(entry.status, {
      'Content-Type': entry.contentType ?? 'text/html; charset=utf-8',
    });
    res.end(entry.body);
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

describe('runBfsCrawl', () => {
  it('traverses pages in BFS level order and enforces maxDepth without revisiting cycles', async () => {
    const report = await runBfsCrawl({
      seedUrls: [`${baseUrl}/`],
      allowedDomains: ['127.0.0.1'],
      maxDepth: 2,
      maxPages: 20,
      allowPrivateNetwork: true,
    });

    const crawledUrls = report.pages.map((p) => new URL(p.finalUrl).pathname);
    expect(crawledUrls).toEqual(['/', '/a', '/b', '/c', '/d']);
    expect(report.pages.map((p) => p.depth)).toEqual([0, 1, 1, 2, 2]);
    expect(crawledUrls).not.toContain('/e');
    expect(report.failures.map((f) => new URL(f.url).pathname)).toEqual([
      '/broken',
      '/asset.json',
    ]);
  });

  it('respects maxPages limit even when more links remain in queue', async () => {
    const report = await runBfsCrawl({
      seedUrls: [`${baseUrl}/`],
      allowedDomains: ['127.0.0.1'],
      maxDepth: 5,
      maxPages: 2,
      allowPrivateNetwork: true,
    });

    expect(report.pages).toHaveLength(2);
    expect(report.pages.map((p) => new URL(p.finalUrl).pathname)).toEqual(['/', '/a']);
  });

  it('ignores disallowed or invalid seed URLs', async () => {
    const report = await runBfsCrawl({
      seedUrls: ['https://disallowed.example.com/', 'not-a-url'],
      allowedDomains: ['127.0.0.1'],
      maxDepth: 2,
      maxPages: 10,
    });

    expect(report.pages).toHaveLength(0);
    expect(report.failures).toHaveLength(0);
    expect(report.discoveredCount).toBe(0);
  });
});
