import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { MetricsRegistry } from '@crawlscope/config';
import type {
  AnalyticsRepository,
  CrawlJobRepository,
  DocumentRepository,
  WebsiteRepository,
} from '@crawlscope/database';
import type { FrontierStats, DiscoverUrlInput, DiscoverResult } from '@crawlscope/crawler/frontier';
import type { WorkerStatusRecord } from '@crawlscope/crawler/worker';
import type { HealthStatus } from '@crawlscope/shared-types';
import type { SearchEngineClient } from './searchClient.js';
import {
  createAdminAuthMiddleware,
  createRateLimiter,
  securityHeaders,
  type RateLimitOptions,
} from './security.js';
import { buildHighlightedSnippet } from './snippet.js';

export interface FrontierAdminClient {
  discoverMany(inputs: DiscoverUrlInput[]): Promise<DiscoverResult[]>;
  getStats(): Promise<FrontierStats>;
}

export interface WorkerRegistryReader {
  listWorkers(): Promise<WorkerStatusRecord[]>;
}

export interface ApiDependencies {
  checkHealth: () => Promise<HealthStatus>;
  websiteRepo: WebsiteRepository;
  crawlJobRepo: CrawlJobRepository;
  documentRepo: DocumentRepository;
  analyticsRepo: AnalyticsRepository;
  frontier: FrontierAdminClient;
  workerRegistry: WorkerRegistryReader;
  searchClient: SearchEngineClient;
  adminApiKey?: string;
  rateLimit?: RateLimitOptions;
  metrics?: MetricsRegistry;
}

function parsePositiveInt(raw: unknown, fallback: number, max?: number): number {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    return fallback;
  }
  return max !== undefined ? Math.min(parsed, max) : parsed;
}

function parseOptionalEpoch(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.trim()) {
    return undefined;
  }
  const asNum = Number(raw);
  if (!Number.isNaN(asNum) && Number.isFinite(asNum)) {
    return Math.floor(asNum);
  }
  const asDate = Date.parse(raw);
  if (!Number.isNaN(asDate)) {
    return Math.floor(asDate / 1000);
  }
  return undefined;
}

function parseRankingMode(raw: unknown): 'doc_id' | 'tf_idf' | 'bm25' | 'bm25_combined' {
  if (raw === 'doc_id' || raw === 'tf_idf' || raw === 'bm25' || raw === 'bm25_combined') {
    return raw;
  }
  return 'bm25_combined';
}

export function createApp(deps: ApiDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const metrics = deps.metrics ?? new MetricsRegistry();
  const searchRequests = metrics.counter(
    'crawlscope_search_requests_total',
    'Total search API queries'
  );
  const searchZeroResults = metrics.counter(
    'crawlscope_search_zero_results_total',
    'Total zero-result search queries'
  );
  const searchDurationMs = metrics.histogram(
    'crawlscope_search_duration_ms',
    'Search API latency in milliseconds'
  );
  const frontierPendingGauge = metrics.gauge(
    'crawlscope_frontier_pending',
    'Pending URLs in frontier'
  );
  const frontierProcessingGauge = metrics.gauge(
    'crawlscope_frontier_processing',
    'In-flight URLs in frontier'
  );
  const frontierDlqGauge = metrics.gauge(
    'crawlscope_frontier_dlq',
    'Dead-letter queue URLs in frontier'
  );
  const indexDocsGauge = metrics.gauge(
    'crawlscope_index_live_documents',
    'Live indexed documents in C++ search engine'
  );
  const indexSegmentsGauge = metrics.gauge(
    'crawlscope_index_segments',
    'Active segments in C++ search engine'
  );

  const adminAuth = createAdminAuthMiddleware(deps.adminApiKey);
  if (deps.rateLimit) {
    app.use('/api', createRateLimiter(deps.rateLimit));
  }

  app.get('/metrics', async (_req: Request, res: Response) => {
    const [frontierStats, indexStats] = await Promise.all([
      deps.frontier.getStats().catch(() => null),
      deps.searchClient.getStats().catch(() => null),
    ]);
    if (frontierStats) {
      frontierPendingGauge.set(frontierStats.pending);
      frontierProcessingGauge.set(frontierStats.processing);
      frontierDlqGauge.set(frontierStats.dlq ?? 0);
    }
    if (indexStats) {
      indexDocsGauge.set(indexStats.liveDocuments);
      indexSegmentsGauge.set(indexStats.segmentCount);
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return res.send(metrics.renderPrometheus());
  });

  app.get('/', (_req: Request, res: Response) => {
    res.json({
      name: 'CrawlScope API',
      version: '0.1.0',
      endpoints: {
        health: '/health',
        metrics: '/metrics',
        websites: '/api/websites',
        crawls: '/api/crawls',
        search: '/api/search',
        documents: '/api/documents/:id',
        indexStats: '/api/index/stats',
        analytics: '/api/analytics',
      },
    });
  });

  app.get('/health', async (_req: Request, res: Response) => {
    const health = await deps.checkHealth();
    const httpStatus = health.status === 'healthy' ? 200 : 503;
    return res.status(httpStatus).json(health);
  });

  app.post('/api/websites', adminAuth, async (req: Request, res: Response) => {
    try {
      const {
        name,
        baseUrl,
        allowedDomains,
        seedUrls,
        maxDepth,
        maxPages,
        maxConcurrencyPerDomain,
        crawlDelayMs,
        isActive,
      } = req.body ?? {};

      if (
        typeof name !== 'string' ||
        !name.trim() ||
        typeof baseUrl !== 'string' ||
        !baseUrl.trim() ||
        !Array.isArray(allowedDomains) ||
        allowedDomains.length === 0 ||
        !Array.isArray(seedUrls) ||
        seedUrls.length === 0
      ) {
        return res.status(400).json({
          error: 'name, baseUrl, allowedDomains[], and seedUrls[] are required',
        });
      }

      const created = await deps.websiteRepo.create({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        allowedDomains,
        seedUrls,
        maxDepth,
        maxPages,
        maxConcurrencyPerDomain,
        crawlDelayMs,
        isActive,
      });

      return res.status(201).json(created);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create website',
      });
    }
  });

  app.get('/api/websites', async (req: Request, res: Response) => {
    try {
      const onlyActive = req.query.active === 'true';
      const websites = await deps.websiteRepo.list(onlyActive);
      return res.json({ websites });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list websites',
      });
    }
  });

  app.get('/api/websites/:id', async (req: Request, res: Response) => {
    try {
      const website = await deps.websiteRepo.findById(String(req.params.id));
      if (!website) {
        return res.status(404).json({ error: 'Website not found' });
      }
      return res.json(website);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load website',
      });
    }
  });

  app.patch('/api/websites/:id', adminAuth, async (req: Request, res: Response) => {
    try {
      const updated = await deps.websiteRepo.update(String(req.params.id), req.body ?? {});
      if (!updated) {
        return res.status(404).json({ error: 'Website not found' });
      }
      return res.json(updated);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update website',
      });
    }
  });

  app.delete('/api/websites/:id', adminAuth, async (req: Request, res: Response) => {
    try {
      const removed = await deps.websiteRepo.remove(String(req.params.id));
      if (!removed) {
        return res.status(404).json({ error: 'Website not found' });
      }
      return res.status(204).send();
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to remove website',
      });
    }
  });

  app.post('/api/crawls', adminAuth, async (req: Request, res: Response) => {
    try {
      const websiteId = req.body?.websiteId;
      if (typeof websiteId !== 'string' || !websiteId.trim()) {
        return res.status(400).json({ error: 'websiteId is required' });
      }

      const website = await deps.websiteRepo.findById(websiteId);
      if (!website) {
        return res.status(404).json({ error: 'Website not found' });
      }

      const seedResults = await deps.frontier.discoverMany(
        website.seedUrls.map((url) => ({
          url,
          depth: 0,
          priority: 0,
          allowedDomains: website.allowedDomains,
        }))
      );

      const job = await deps.crawlJobRepo.create(website.id, 'RUNNING');
      return res.status(201).json({
        job,
        seededCount: seedResults.filter((r) => r.outcome === 'ADDED').length,
        seedResults,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start crawl',
      });
    }
  });

  app.get('/api/crawls', async (req: Request, res: Response) => {
    try {
      const limit = parsePositiveInt(req.query.limit, 50, 200);
      const jobs = await deps.crawlJobRepo.list(limit);
      return res.json({ jobs });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list crawl jobs',
      });
    }
  });

  app.get('/api/crawls/:id', async (req: Request, res: Response) => {
    try {
      const job = await deps.crawlJobRepo.findById(String(req.params.id));
      if (!job) {
        return res.status(404).json({ error: 'Crawl job not found' });
      }
      const frontier = await deps.frontier.getStats();
      return res.json({ job, frontier });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch crawl status',
      });
    }
  });

  app.post('/api/crawls/:id/pause', adminAuth, async (req: Request, res: Response) => {
    try {
      const updated = await deps.crawlJobRepo.updateStatus(String(req.params.id), 'PAUSED');
      if (!updated) {
        return res.status(404).json({ error: 'Crawl job not found' });
      }
      return res.json(updated);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to pause crawl job',
      });
    }
  });

  app.post('/api/crawls/:id/resume', adminAuth, async (req: Request, res: Response) => {
    try {
      const updated = await deps.crawlJobRepo.updateStatus(String(req.params.id), 'RUNNING');
      if (!updated) {
        return res.status(404).json({ error: 'Crawl job not found' });
      }
      return res.json(updated);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to resume crawl job',
      });
    }
  });

  app.post('/api/crawls/:id/cancel', adminAuth, async (req: Request, res: Response) => {
    try {
      const updated = await deps.crawlJobRepo.updateStatus(String(req.params.id), 'CANCELLED');
      if (!updated) {
        return res.status(404).json({ error: 'Crawl job not found' });
      }
      return res.json(updated);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to cancel crawl job',
      });
    }
  });

  app.get('/api/search/suggest', async (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const suggestions = await deps.analyticsRepo.getSearchSuggestions(q, 6);
      return res.json({ query: q, suggestions });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch suggestions',
      });
    }
  });

  app.get('/api/search', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      return res.status(400).json({ error: 'Query parameter q is required' });
    }

    const limit = parsePositiveInt(req.query.limit, 10, 100);
    const offset = parsePositiveInt(req.query.offset, 0);
    const domainFilter =
      typeof req.query.domain === 'string' && req.query.domain.trim()
        ? req.query.domain.trim()
        : undefined;
    const minFetchedAt = parseOptionalEpoch(req.query.from);
    const maxFetchedAt = parseOptionalEpoch(req.query.to);
    const rankingMode = parseRankingMode(req.query.mode);
    const includeExplanation = req.query.explain === 'true';

    const startTime = performance.now();
    try {
      const engineOut = await deps.searchClient.search({
        query,
        limit,
        offset,
        domainFilter,
        minFetchedAt,
        maxFetchedAt,
        rankingMode,
        includeExplanation,
      });

      const docIds = engineOut.hits.map((h) => h.documentId);
      let snippetMap = new Map<number, { content: string; description: string }>();
      try {
        const fetched = await deps.analyticsRepo.findDocumentContentsByIds(docIds);
        snippetMap = fetched;
      } catch {
        snippetMap = new Map();
      }

      const tookMs = Number((performance.now() - startTime).toFixed(2));
      searchRequests.inc(1, { mode: rankingMode });
      searchDurationMs.observe(tookMs, { mode: rankingMode });
      if (engineOut.totalResults === 0) {
        searchZeroResults.inc(1);
      }

      const results = engineOut.hits.map((hit, idx) => {
        const dbRow = snippetMap.get(hit.documentId);
        const rawSource = dbRow?.content || dbRow?.description || hit.title || hit.url;
        return {
          documentId: hit.documentId,
          title: hit.title || hit.url,
          url: hit.url,
          snippet: buildHighlightedSnippet(rawSource, query),
          score: Number(hit.score.toFixed(4)),
          rank: offset + idx + 1,
          fetchedAt: hit.fetchedAt,
          ...(hit.explanation ? { explanation: hit.explanation } : {}),
        };
      });

      await deps.analyticsRepo
        .recordSearchQuery({
          queryText: query,
          normalizedQuery: query.toLowerCase(),
          resultCount: engineOut.totalResults,
          tookMs,
          domainFilter,
        })
        .catch(() => undefined);

      return res.json({
        query,
        totalResults: engineOut.totalResults,
        tookMs,
        engineTookUs: engineOut.tookUs,
        offset,
        limit,
        rankingMode,
        results,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Search failed',
      });
    }
  });

  app.get('/api/documents/:id', async (req: Request, res: Response) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid document id' });
    }
    try {
      const doc = await deps.analyticsRepo.findDocumentDetail(id);
      if (!doc) {
        return res.status(404).json({ error: 'Document not found' });
      }
      const attempts = await deps.documentRepo.getCrawlAttempts(doc.urlId);
      return res.json({ document: doc, crawlAttempts: attempts });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect document',
      });
    }
  });

  app.get('/api/index/stats', async (_req: Request, res: Response) => {
    try {
      const stats = await deps.searchClient.getStats();
      return res.json(stats);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load index stats',
      });
    }
  });

  app.post('/api/index/sync', adminAuth, async (req: Request, res: Response) => {
    try {
      const batchSize = parsePositiveInt(
        req.body?.limit ? String(req.body.limit) : undefined,
        100,
        500
      );
      const pending = await deps.documentRepo.findPendingIndexDocuments(batchSize);
      if (pending.length === 0) {
        const stats = await deps.searchClient.getStats();
        return res.json({ indexedCount: 0, stats });
      }

      const docsWithUrls = await deps.analyticsRepo.findDocumentContentsByIds(
        pending.map((d) => d.id)
      );

      const payload = pending.map((doc) => ({
        docId: doc.id,
        url: docsWithUrls.get(doc.id)?.url ?? doc.canonicalUrl ?? '',
        title: doc.title,
        content: doc.content,
        fetchedAt: Math.floor(doc.fetchedAt.getTime() / 1000),
        headings: doc.headings.join(' '),
      }));

      const indexed = await deps.searchClient.indexDocuments(payload);
      for (const doc of pending) {
        await deps.documentRepo.markDocumentIndexed(doc.id);
      }

      return res.json({
        indexedCount: pending.length,
        version: indexed.version,
        stats: indexed.stats,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to sync pending documents',
      });
    }
  });

  app.post('/api/index/compact', adminAuth, async (_req: Request, res: Response) => {
    try {
      const result = await deps.searchClient.compact();
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to compact index segments',
      });
    }
  });

  app.get('/api/frontier/stats', adminAuth, async (_req: Request, res: Response) => {
    try {
      const [frontier, workers] = await Promise.all([
        deps.frontier.getStats(),
        deps.workerRegistry.listWorkers(),
      ]);
      return res.json({ frontier, workers });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load frontier stats',
      });
    }
  });

  app.get('/api/workers', adminAuth, async (_req: Request, res: Response) => {
    try {
      const workers = await deps.workerRegistry.listWorkers();
      return res.json({ workers });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list workers',
      });
    }
  });

  app.get('/api/analytics', adminAuth, async (_req: Request, res: Response) => {
    try {
      const [corpus, search, indexStats, frontier, workers] = await Promise.all([
        deps.analyticsRepo.getCorpusAnalytics().catch(() => null),
        deps.analyticsRepo.getSearchAnalytics().catch(() => null),
        deps.searchClient.getStats().catch(() => null),
        deps.frontier.getStats().catch(() => null),
        deps.workerRegistry.listWorkers().catch(() => []),
      ]);

      return res.json({
        corpus,
        search,
        index: indexStats,
        frontier,
        workers,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load analytics',
      });
    }
  });

  return app;
}
