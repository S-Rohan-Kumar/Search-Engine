import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchPage } from '../src/fetcher.js';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const urlPath = req.url ?? '/';

    if (urlPath === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>OK</title></head><body>Hello</body></html>');
      return;
    }

    if (urlPath === '/redirect-local') {
      res.writeHead(302, { Location: '/ok' });
      res.end();
      return;
    }

    if (urlPath === '/redirect-external') {
      res.writeHead(302, { Location: 'https://external.example.com/page' });
      res.end();
      return;
    }

    if (urlPath === '/redirect-loop') {
      res.writeHead(302, { Location: '/redirect-loop' });
      res.end();
      return;
    }

    if (urlPath === '/not-found') {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('Not found');
      return;
    }

    if (urlPath === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"hello":"world"}');
      return;
    }

    if (urlPath === '/large-header') {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Content-Length': '5000',
      });
      res.end('x'.repeat(5000));
      return;
    }

    if (urlPath === '/large-chunked') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.write('a'.repeat(600));
      res.write('b'.repeat(600));
      res.end();
      return;
    }

    if (urlPath === '/slow') {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('Too late');
        }
      }, 300);
      return;
    }

    res.writeHead(500);
    res.end('Error');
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

describe('fetchPage', () => {
  it('fetches an HTML page successfully', async () => {
    const result = await fetchPage(`${baseUrl}/ok`, { allowPrivateNetwork: true });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe(200);
      expect(result.contentType).toBe('text/html');
      expect(result.html).toContain('<title>OK</title>');
    }
  });

  it('follows same-domain redirects and updates finalUrl', async () => {
    const result = await fetchPage(`${baseUrl}/redirect-local`, {
      allowedDomains: ['127.0.0.1'],
      allowPrivateNetwork: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.finalUrl).toBe(`${baseUrl}/ok`);
    }
  });

  it('blocks redirects to disallowed external domains', async () => {
    const result = await fetchPage(`${baseUrl}/redirect-external`, {
      allowedDomains: ['127.0.0.1'],
      allowPrivateNetwork: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('disallowed_redirect_domain');
    }
  });

  it('detects redirect loops', async () => {
    const result = await fetchPage(`${baseUrl}/redirect-loop`, { allowPrivateNetwork: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('too_many_redirects');
    }
  });

  it('reports HTTP errors like 404', async () => {
    const result = await fetchPage(`${baseUrl}/not-found`, { allowPrivateNetwork: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('http_error');
      expect(result.status).toBe(404);
    }
  });

  it('rejects non-HTML content types', async () => {
    const result = await fetchPage(`${baseUrl}/json`, { allowPrivateNetwork: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('unsupported_content_type');
    }
  });

  it('enforces maxBytes on declared Content-Length and chunked streams', async () => {
    const declared = await fetchPage(`${baseUrl}/large-header`, {
      maxBytes: 1024,
      allowPrivateNetwork: true,
    });
    expect(declared.ok).toBe(false);
    if (!declared.ok) {
      expect(declared.reason).toBe('response_too_large');
    }

    const chunked = await fetchPage(`${baseUrl}/large-chunked`, {
      maxBytes: 1024,
      allowPrivateNetwork: true,
    });
    expect(chunked.ok).toBe(false);
    if (!chunked.ok) {
      expect(chunked.reason).toBe('response_too_large');
    }
  });

  it('aborts requests exceeding timeoutMs', async () => {
    const result = await fetchPage(`${baseUrl}/slow`, {
      timeoutMs: 50,
      allowPrivateNetwork: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('timeout');
    }
  });
});
