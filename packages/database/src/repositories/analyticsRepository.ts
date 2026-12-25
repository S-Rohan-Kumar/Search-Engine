import type { Queryable } from '../pool.js';

export interface SearchQueryRecordInput {
  queryText: string;
  normalizedQuery: string;
  resultCount: number;
  tookMs: number;
  domainFilter?: string;
}

export interface PopularQueryMetric {
  query: string;
  count: number;
  avgTookMs: number;
  avgResults: number;
}

export interface SearchAnalyticsSummary {
  totalQueries: number;
  zeroResultQueries: number;
  latencyPercentiles: {
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
  };
  popularQueries: PopularQueryMetric[];
  zeroResultList: Array<{ query: string; count: number; lastSeenAt: string }>;
}

export interface CorpusAnalyticsSummary {
  totalWebsites: number;
  totalUrls: number;
  urlsByStatus: Record<string, number>;
  indexedDocuments: number;
  pendingIndexDocuments: number;
  totalCrawlAttempts: number;
  failedCrawlAttempts: number;
  avgCrawlDurationMs: number;
}

export interface DocumentSnippetRow {
  id: number;
  content: string;
  headings: string[];
  description: string;
  url: string;
}

export interface DocumentDetailRecord {
  id: number;
  urlId: number;
  url: string;
  canonicalUrl: string | null;
  title: string;
  description: string;
  headings: string[];
  content: string;
  contentHash: string;
  simHash: string;
  contentLength: number;
  wordCount: number;
  httpStatus: number;
  indexStatus: string;
  fetchedAt: Date;
  indexedAt: Date | null;
  links: string[];
}

export class AnalyticsRepository {
  constructor(private readonly db: Queryable) {}

  async recordSearchQuery(input: SearchQueryRecordInput): Promise<void> {
    await this.db.query(
      `
        INSERT INTO search_queries (query_text, normalized_query, result_count, took_ms, domain_filter)
        VALUES ($1, $2, $3, $4, $5)
      `,
      [
        input.queryText,
        input.normalizedQuery,
        input.resultCount,
        input.tookMs,
        input.domainFilter ?? null,
      ]
    );
  }

  async getSearchSuggestions(prefix: string, limit = 6): Promise<string[]> {
    const clean = prefix.trim().toLowerCase();
    if (!clean) {
      return [];
    }
    const result = await this.db.query<{ suggestion: string }>(
      `
        SELECT DISTINCT normalized_query AS suggestion
        FROM search_queries
        WHERE normalized_query LIKE $1 AND result_count > 0
        LIMIT $2
      `,
      [`${clean}%`, limit]
    );
    return result.rows.map((r) => r.suggestion);
  }

  async findDocumentContentsByIds(ids: number[]): Promise<Map<number, DocumentSnippetRow>> {
    if (ids.length === 0) {
      return new Map();
    }
    const result = await this.db.query<{
      id: string | number;
      content: string;
      headings: string[];
      description: string;
      url: string;
    }>(
      `
        SELECT d.id, d.content, d.headings, d.description, u.url
        FROM documents d
        JOIN urls u ON u.id = d.url_id
        WHERE d.id = ANY($1::bigint[])
      `,
      [ids]
    );

    const map = new Map<number, DocumentSnippetRow>();
    for (const row of result.rows) {
      const id = typeof row.id === 'number' ? row.id : Number.parseInt(row.id, 10);
      map.set(id, {
        id,
        content: row.content,
        headings: row.headings,
        description: row.description,
        url: row.url,
      });
    }
    return map;
  }

  async findDocumentDetail(documentId: number): Promise<DocumentDetailRecord | null> {
    const result = await this.db.query<{
      id: string | number;
      url_id: string | number;
      url: string;
      canonical_url: string | null;
      title: string;
      description: string;
      headings: string[];
      content: string;
      content_hash: string;
      sim_hash: string;
      content_length: number;
      word_count: number;
      http_status: number;
      index_status: string;
      fetched_at: Date;
      indexed_at: Date | null;
    }>(
      `
        SELECT d.*, u.url
        FROM documents d
        JOIN urls u ON u.id = d.url_id
        WHERE d.id = $1
      `,
      [documentId]
    );

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    const linksRes = await this.db.query<{ target_url: string }>(
      'SELECT target_url FROM document_links WHERE source_document_id = $1 ORDER BY id ASC LIMIT 200',
      [documentId]
    );

    return {
      id: typeof row.id === 'number' ? row.id : Number.parseInt(row.id, 10),
      urlId: typeof row.url_id === 'number' ? row.url_id : Number.parseInt(row.url_id, 10),
      url: row.url,
      canonicalUrl: row.canonical_url,
      title: row.title,
      description: row.description,
      headings: row.headings,
      content: row.content,
      contentHash: row.content_hash,
      simHash: row.sim_hash,
      contentLength: row.content_length,
      wordCount: row.word_count,
      httpStatus: row.http_status,
      indexStatus: row.index_status,
      fetchedAt: new Date(row.fetched_at),
      indexedAt: row.indexed_at ? new Date(row.indexed_at) : null,
      links: linksRes.rows.map((l) => l.target_url),
    };
  }

  async getSearchAnalytics(): Promise<SearchAnalyticsSummary> {
    const totalsRes = await this.db.query<{
      total: string;
      zero_count: string;
      p50: number | null;
      p95: number | null;
      p99: number | null;
    }>(`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE result_count = 0) AS zero_count,
        PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY took_ms) AS p50,
        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY took_ms) AS p95,
        PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY took_ms) AS p99
      FROM search_queries
    `);

    const popularRes = await this.db.query<{
      query: string;
      count: string;
      avg_took_ms: number;
      avg_results: number;
    }>(`
      SELECT
        normalized_query AS query,
        COUNT(*) AS count,
        AVG(took_ms) AS avg_took_ms,
        AVG(result_count) AS avg_results
      FROM search_queries
      GROUP BY normalized_query
      ORDER BY count DESC, query ASC
      LIMIT 10
    `);

    const zeroRes = await this.db.query<{
      query: string;
      count: string;
      last_seen: Date;
    }>(`
      SELECT
        normalized_query AS query,
        COUNT(*) AS count,
        MAX(created_at) AS last_seen
      FROM search_queries
      WHERE result_count = 0
      GROUP BY normalized_query
      ORDER BY count DESC, last_seen DESC
      LIMIT 10
    `);

    const row = totalsRes.rows[0];
    return {
      totalQueries: Number.parseInt(row?.total ?? '0', 10),
      zeroResultQueries: Number.parseInt(row?.zero_count ?? '0', 10),
      latencyPercentiles: {
        p50Ms: Number((row?.p50 ?? 0).toFixed(2)),
        p95Ms: Number((row?.p95 ?? 0).toFixed(2)),
        p99Ms: Number((row?.p99 ?? 0).toFixed(2)),
      },
      popularQueries: popularRes.rows.map((p) => ({
        query: p.query,
        count: Number.parseInt(p.count, 10),
        avgTookMs: Number(Number(p.avg_took_ms).toFixed(2)),
        avgResults: Number(Number(p.avg_results).toFixed(1)),
      })),
      zeroResultList: zeroRes.rows.map((z) => ({
        query: z.query,
        count: Number.parseInt(z.count, 10),
        lastSeenAt: new Date(z.last_seen).toISOString(),
      })),
    };
  }

  async getCorpusAnalytics(): Promise<CorpusAnalyticsSummary> {
    const [websitesRes, urlsRes, docsRes, attemptsRes] = await Promise.all([
      this.db.query<{ count: string }>('SELECT COUNT(*) AS count FROM websites'),
      this.db.query<{ status: string; count: string }>(
        'SELECT status, COUNT(*) AS count FROM urls GROUP BY status'
      ),
      this.db.query<{ index_status: string; count: string }>(
        'SELECT index_status, COUNT(*) AS count FROM documents GROUP BY index_status'
      ),
      this.db.query<{ total: string; failed: string; avg_ms: number | null }>(`
        SELECT
          COUNT(*) AS total,
          COUNT(*) FILTER (WHERE error IS NOT NULL OR http_status >= 400) AS failed,
          AVG(duration_ms) AS avg_ms
        FROM crawl_attempts
      `),
    ]);

    const urlsByStatus: Record<string, number> = {};
    let totalUrls = 0;
    for (const r of urlsRes.rows) {
      const c = Number.parseInt(r.count, 10);
      urlsByStatus[r.status] = c;
      totalUrls += c;
    }

    let indexedDocuments = 0;
    let pendingIndexDocuments = 0;
    for (const r of docsRes.rows) {
      const c = Number.parseInt(r.count, 10);
      if (r.index_status === 'INDEXED') {
        indexedDocuments = c;
      } else if (r.index_status === 'PENDING_INDEX') {
        pendingIndexDocuments = c;
      }
    }

    const attemptRow = attemptsRes.rows[0];
    return {
      totalWebsites: Number.parseInt(websitesRes.rows[0]?.count ?? '0', 10),
      totalUrls,
      urlsByStatus,
      indexedDocuments,
      pendingIndexDocuments,
      totalCrawlAttempts: Number.parseInt(attemptRow?.total ?? '0', 10),
      failedCrawlAttempts: Number.parseInt(attemptRow?.failed ?? '0', 10),
      avgCrawlDurationMs: Number(Number(attemptRow?.avg_ms ?? 0).toFixed(2)),
    };
  }
}
