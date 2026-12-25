import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { UrlStatus } from '@crawlscope/shared-types';
import {
  CrawlJobRepository,
  createPgPool,
  DocumentRepository,
  runMigrations,
  WebsiteRepository,
} from '../src/index.js';

let pool: Pool;
let websites: WebsiteRepository;
let crawlJobs: CrawlJobRepository;
let documents: DocumentRepository;
let createdWebsiteId: string | null = null;

beforeAll(async () => {
  pool = createPgPool();
  await runMigrations(pool);
  websites = new WebsiteRepository(pool);
  crawlJobs = new CrawlJobRepository(pool);
  documents = new DocumentRepository(pool);
});

afterAll(async () => {
  if (createdWebsiteId) {
    await websites.remove(createdWebsiteId);
  }
  await pool.end();
});

describe('PostgreSQL database integration', () => {
  it('persists websites, deduplicates unchanged content, detects updates, logs attempts, and tracks PENDING_INDEX', async () => {
    const site = await websites.create({
      name: 'Test Docs',
      baseUrl: 'https://example.com',
      allowedDomains: ['example.com'],
      seedUrls: ['https://example.com/'],
      maxDepth: 2,
      maxPages: 50,
    });
    createdWebsiteId = site.id;

    const job = await crawlJobs.create(site.id, 'RUNNING');
    expect(job.status).toBe('RUNNING');
    const pausedJob = await crawlJobs.updateStatus(job.id, 'PAUSED');
    expect(pausedJob?.status).toBe('PAUSED');

    const first = await documents.saveDocument({
      websiteId: site.id,
      url: 'https://example.com/guide',
      normalizedUrl: 'https://example.com/guide',
      depth: 0,
      title: 'Guide v1',
      headings: ['Intro'],
      content: 'Version one content',
      links: ['https://example.com/a', 'https://example.com/b'],
      contentHash: 'hash-v1',
      simHash: '0000000000000001',
      contentLength: 19,
      wordCount: 3,
      httpStatus: 200,
    });
    expect(first.outcome).toBe('CREATED');

    const unchanged = await documents.saveDocument({
      websiteId: site.id,
      url: 'https://example.com/guide',
      normalizedUrl: 'https://example.com/guide',
      depth: 0,
      title: 'Guide v1',
      headings: ['Intro'],
      content: 'Version one content',
      links: ['https://example.com/a', 'https://example.com/b'],
      contentHash: 'hash-v1',
      simHash: '0000000000000001',
      contentLength: 19,
      wordCount: 3,
      httpStatus: 200,
    });
    expect(unchanged.outcome).toBe('UNCHANGED');
    expect(unchanged.documentId).toBe(first.documentId);

    const updated = await documents.saveDocument({
      websiteId: site.id,
      url: 'https://example.com/guide',
      normalizedUrl: 'https://example.com/guide',
      depth: 0,
      title: 'Guide v2',
      headings: ['Intro', 'Updated'],
      content: 'Version two content',
      links: ['https://example.com/c'],
      contentHash: 'hash-v2',
      simHash: '0000000000000002',
      contentLength: 19,
      wordCount: 3,
      httpStatus: 200,
    });
    expect(updated.outcome).toBe('UPDATED');
    expect(updated.documentId).toBe(first.documentId);

    const pending = await documents.findPendingIndexDocuments(50);
    expect(pending.some((d) => d.id === first.documentId)).toBe(true);

    await documents.markDocumentIndexed(first.documentId);
    const reloaded = await documents.findDocumentById(first.documentId);
    expect(reloaded?.indexStatus).toBe('INDEXED');
    expect(reloaded?.title).toBe('Guide v2');

    const attempt = await documents.recordCrawlAttempt({
      websiteId: site.id,
      url: 'https://example.com/guide',
      normalizedUrl: 'https://example.com/guide',
      depth: 0,
      status: UrlStatus.COMPLETED,
      workerId: 'worker-test-1',
      httpStatus: 200,
      durationMs: 42,
    });
    expect(attempt.workerId).toBe('worker-test-1');

    const history = await documents.getCrawlAttempts(first.urlId);
    expect(history.length).toBeGreaterThanOrEqual(1);
  });
});
