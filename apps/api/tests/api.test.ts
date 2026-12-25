import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp, type ApiDependencies } from '../src/app.js';
import { buildHighlightedSnippet } from '../src/snippet.js';

function createMockDeps(): ApiDependencies {
  const recordedQueries: Array<{ queryText: string; resultCount: number }> = [];

  return {
    checkHealth: vi.fn().mockResolvedValue({
      status: 'healthy',
      timestamp: '2026-12-25T00:00:00.000Z',
      uptimeSeconds: 10,
      services: {
        postgres: { status: 'up', latencyMs: 2 },
        redis: { status: 'up', latencyMs: 1 },
      },
    }),
    websiteRepo: {
      create: vi.fn().mockResolvedValue({
        id: 'site-1',
        name: 'React Docs',
        baseUrl: 'https://react.dev',
        allowedDomains: ['react.dev'],
        seedUrls: ['https://react.dev/learn'],
        maxDepth: 3,
        maxPages: 500,
        maxConcurrencyPerDomain: 2,
        crawlDelayMs: 1000,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      findById: vi.fn().mockResolvedValue({
        id: 'site-1',
        name: 'React Docs',
        baseUrl: 'https://react.dev',
        allowedDomains: ['react.dev'],
        seedUrls: ['https://react.dev/learn'],
        maxDepth: 3,
        maxPages: 500,
        maxConcurrencyPerDomain: 2,
        crawlDelayMs: 1000,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      list: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue(null),
      remove: vi.fn().mockResolvedValue(true),
    } as unknown as ApiDependencies['websiteRepo'],
    crawlJobRepo: {
      create: vi.fn().mockResolvedValue({
        id: 'job-1',
        websiteId: 'site-1',
        status: 'RUNNING',
        pagesCrawled: 0,
        pagesFailed: 0,
        startedAt: new Date(),
        finishedAt: null,
        createdAt: new Date(),
      }),
      findById: vi.fn().mockResolvedValue({
        id: 'job-1',
        websiteId: 'site-1',
        status: 'RUNNING',
        pagesCrawled: 5,
        pagesFailed: 0,
        startedAt: new Date(),
        finishedAt: null,
        createdAt: new Date(),
      }),
      list: vi.fn().mockResolvedValue([]),
      updateStatus: vi.fn().mockImplementation(async (id, status) => ({
        id,
        websiteId: 'site-1',
        status,
        pagesCrawled: 5,
        pagesFailed: 0,
        startedAt: new Date(),
        finishedAt: status === 'CANCELLED' ? new Date() : null,
        createdAt: new Date(),
      })),
    } as unknown as ApiDependencies['crawlJobRepo'],
    documentRepo: {
      findPendingIndexDocuments: vi.fn().mockResolvedValue([]),
      markDocumentIndexed: vi.fn().mockResolvedValue(undefined),
      getCrawlAttempts: vi.fn().mockResolvedValue([]),
    } as unknown as ApiDependencies['documentRepo'],
    analyticsRepo: {
      findDocumentContentsByIds: vi.fn().mockResolvedValue(
        new Map([
          [
            101,
            {
              id: 101,
              content: 'JavaScript uses an event loop and microtask queue to process async callbacks.',
              headings: ['Event Loop'],
              description: '',
              url: 'https://react.dev/event-loop',
            },
          ],
        ])
      ),
      findDocumentDetail: vi.fn().mockResolvedValue({
        id: 101,
        urlId: 10,
        url: 'https://react.dev/event-loop',
        canonicalUrl: 'https://react.dev/event-loop',
        title: 'Understanding Event Loop',
        description: 'Async guide',
        headings: ['Event Loop'],
        content: 'JavaScript uses an event loop.',
        contentHash: 'abc',
        simHash: '0001',
        contentLength: 32,
        wordCount: 6,
        httpStatus: 200,
        indexStatus: 'INDEXED',
        fetchedAt: new Date(),
        indexedAt: new Date(),
        links: ['https://react.dev/promises'],
      }),
      recordSearchQuery: vi.fn().mockImplementation(async (input) => {
        recordedQueries.push(input);
      }),
      getSearchSuggestions: vi.fn().mockResolvedValue(['javascript event loop']),
      getSearchAnalytics: vi.fn().mockResolvedValue({
        totalQueries: 12,
        zeroResultQueries: 1,
        latencyPercentiles: { p50Ms: 2.1, p95Ms: 6.4, p99Ms: 9.8 },
        popularQueries: [{ query: 'event loop', count: 5, avgTookMs: 2.4, avgResults: 3 }],
        zeroResultList: [],
      }),
      getCorpusAnalytics: vi.fn().mockResolvedValue({
        totalWebsites: 2,
        totalUrls: 25,
        urlsByStatus: { COMPLETED: 20, PENDING: 5 },
        indexedDocuments: 20,
        pendingIndexDocuments: 0,
        totalCrawlAttempts: 22,
        failedCrawlAttempts: 2,
        avgCrawlDurationMs: 110.5,
      }),
    } as unknown as ApiDependencies['analyticsRepo'],
    frontier: {
      discoverMany: vi.fn().mockResolvedValue([
        { outcome: 'ADDED', normalizedUrl: 'https://react.dev/learn' },
      ]),
      getStats: vi.fn().mockResolvedValue({
        pending: 4,
        processing: 1,
        retryWait: 0,
        completed: 20,
        failed: 1,
        dedup: 26,
      }),
    },
    workerRegistry: {
      listWorkers: vi.fn().mockResolvedValue([
        {
          workerId: 'worker-abc',
          pid: 1234,
          status: 'running',
          activeTasks: 1,
          completedCount: 15,
          failedCount: 0,
          startedAt: 1000,
          lastHeartbeatAt: 2000,
        },
      ]),
    },
    searchClient: {
      search: vi.fn().mockResolvedValue({
        totalResults: 1,
        tookUs: 420,
        hits: [
          {
            documentId: 101,
            url: 'https://react.dev/event-loop',
            title: 'Understanding Event Loop',
            fetchedAt: 1700000000,
            score: 4.8231,
            explanation: {
              totalScore: 4.8231,
              bodyScore: 2.1,
              titleScore: 2.7231,
              headingsScore: 0,
              pagerankScore: 0,
              terms: [],
            },
          },
        ],
      }),
      indexDocuments: vi.fn().mockResolvedValue({
        version: 2,
        stats: { version: 2, segmentCount: 1, liveDocuments: 20, tombstoneCount: 0, retiredPendingCount: 0 },
      }),
      deleteDocuments: vi.fn(),
      compact: vi.fn().mockResolvedValue({
        version: 3,
        retiredCount: 1,
        stats: { version: 3, segmentCount: 1, liveDocuments: 20, tombstoneCount: 0, retiredPendingCount: 0 },
      }),
      getStats: vi.fn().mockResolvedValue({
        version: 2,
        segmentCount: 1,
        liveDocuments: 20,
        tombstoneCount: 0,
        retiredPendingCount: 0,
      }),
      close: vi.fn().mockResolvedValue(undefined),
    },
  };
}

describe('buildHighlightedSnippet', () => {
  it('escapes HTML safely and wraps matched query terms with mark tags', () => {
    const snippet = buildHighlightedSnippet(
      'Use <script>alert(1)</script> inside JavaScript event loop safely.',
      'javascript "event loop"'
    );
    expect(snippet).toContain('&lt;script&gt;');
    expect(snippet).not.toContain('<script>');
    expect(snippet).toContain('<mark>JavaScript</mark>');
    expect(snippet).toContain('<mark>event</mark> <mark>loop</mark>');
  });
});

describe('CrawlScope REST API', () => {
  it('validates and searches with snippets, explanations, and analytics recording', async () => {
    const deps = createMockDeps();
    const app = createApp(deps);

    const missingQ = await request(app).get('/api/search');
    expect(missingQ.status).toBe(400);

    const res = await request(app).get('/api/search?q=event+loop&explain=true&limit=10');
    expect(res.status).toBe(200);
    expect(res.body.totalResults).toBe(1);
    expect(res.body.results[0].documentId).toBe(101);
    expect(res.body.results[0].score).toBe(4.8231);
    expect(res.body.results[0].snippet).toContain('<mark>event</mark>');
    expect(res.body.results[0].explanation.titleScore).toBe(2.7231);
    expect(deps.analyticsRepo.recordSearchQuery).toHaveBeenCalledTimes(1);
  });

  it('creates websites, starts crawls, and pauses/resumes crawl jobs', async () => {
    const deps = createMockDeps();
    const app = createApp(deps);

    const badSite = await request(app).post('/api/websites').send({ name: 'Missing Fields' });
    expect(badSite.status).toBe(400);

    const createdSite = await request(app).post('/api/websites').send({
      name: 'React Docs',
      baseUrl: 'https://react.dev',
      allowedDomains: ['react.dev'],
      seedUrls: ['https://react.dev/learn'],
    });
    expect(createdSite.status).toBe(201);

    const crawlRes = await request(app).post('/api/crawls').send({ websiteId: 'site-1' });
    expect(crawlRes.status).toBe(201);
    expect(crawlRes.body.seededCount).toBe(1);
    expect(crawlRes.body.job.status).toBe('RUNNING');

    const paused = await request(app).post('/api/crawls/job-1/pause');
    expect(paused.status).toBe(200);
    expect(paused.body.status).toBe('PAUSED');

    const resumed = await request(app).post('/api/crawls/job-1/resume');
    expect(resumed.status).toBe(200);
    expect(resumed.body.status).toBe('RUNNING');
  });

  it('serves document details, index stats, compaction, and system analytics', async () => {
    const deps = createMockDeps();
    const app = createApp(deps);

    const docRes = await request(app).get('/api/documents/101');
    expect(docRes.status).toBe(200);
    expect(docRes.body.document.title).toBe('Understanding Event Loop');

    const statsRes = await request(app).get('/api/index/stats');
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.liveDocuments).toBe(20);

    const compactRes = await request(app).post('/api/index/compact');
    expect(compactRes.status).toBe(200);
    expect(compactRes.body.version).toBe(3);

    const analyticsRes = await request(app).get('/api/analytics');
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.search.latencyPercentiles.p95Ms).toBe(6.4);
    expect(analyticsRes.body.corpus.totalWebsites).toBe(2);
    expect(analyticsRes.body.workers).toHaveLength(1);

    const metricsRes = await request(app).get('/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.text).toContain('crawlscope_index_live_documents 20');
    expect(metricsRes.text).toContain('crawlscope_frontier_pending 4');
  });

  it('enforces admin API key authentication, rate limiting, and security headers', async () => {
    const deps = createMockDeps();
    deps.adminApiKey = 'top-secret-admin-key';
    deps.rateLimit = { windowMs: 60000, maxRequests: 3 };
    const app = createApp(deps);

    const unauth = await request(app).post('/api/index/compact');
    expect(unauth.status).toBe(401);
    expect(unauth.headers['x-content-type-options']).toBe('nosniff');
    expect(unauth.headers['x-frame-options']).toBe('DENY');

    const wrongKey = await request(app)
      .post('/api/index/compact')
      .set('Authorization', 'Bearer wrong-key');
    expect(wrongKey.status).toBe(401);

    const validKey = await request(app)
      .post('/api/index/compact')
      .set('Authorization', 'Bearer top-secret-admin-key');
    expect(validKey.status).toBe(200);

    const throttled = await request(app).get('/api/search?q=event');
    expect(throttled.status).toBe(429);
    expect(throttled.headers['retry-after']).toBeDefined();
  });
});
