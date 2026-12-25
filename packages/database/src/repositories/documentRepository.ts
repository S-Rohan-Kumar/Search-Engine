import { UrlStatus } from '@crawlscope/shared-types';
import { withTransaction, type Queryable, type TransactionPool } from '../pool.js';

export type IndexStatus = 'PENDING_INDEX' | 'INDEXED' | 'INDEX_FAILED';

export interface SaveDocumentInput {
  websiteId: string;
  url: string;
  normalizedUrl: string;
  depth: number;
  discoveredFromUrlId?: number | null;
  canonicalUrl?: string;
  title: string;
  description?: string;
  headings: string[];
  content: string;
  links: string[];
  contentHash: string;
  simHash: string;
  contentLength: number;
  wordCount: number;
  httpStatus: number;
  fetchedAt?: Date;
}

export interface SaveDocumentResult {
  outcome: 'CREATED' | 'UPDATED' | 'UNCHANGED';
  urlId: number;
  documentId: number;
}

export interface RecordCrawlAttemptInput {
  websiteId: string;
  url: string;
  normalizedUrl: string;
  depth: number;
  status: UrlStatus;
  workerId: string;
  httpStatus?: number | null;
  durationMs: number;
  error?: string | null;
}

export interface StoredDocument {
  id: number;
  urlId: number;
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
  indexStatus: IndexStatus;
  fetchedAt: Date;
  updatedAt: Date;
  indexedAt: Date | null;
}

export interface StoredCrawlAttempt {
  id: number;
  urlId: number;
  workerId: string;
  httpStatus: number | null;
  durationMs: number;
  error: string | null;
  attemptedAt: Date;
}

interface DocumentRow {
  id: string | number;
  url_id: string | number;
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
  index_status: IndexStatus;
  fetched_at: Date;
  updated_at: Date;
  indexed_at: Date | null;
}

interface CrawlAttemptRow {
  id: string | number;
  url_id: string | number;
  worker_id: string;
  http_status: number | null;
  duration_ms: number;
  error: string | null;
  attempted_at: Date;
}

function toNumericId(value: string | number): number {
  return typeof value === 'number' ? value : Number.parseInt(value, 10);
}

function mapDocumentRow(row: DocumentRow): StoredDocument {
  return {
    id: toNumericId(row.id),
    urlId: toNumericId(row.url_id),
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
    updatedAt: new Date(row.updated_at),
    indexedAt: row.indexed_at ? new Date(row.indexed_at) : null,
  };
}

function mapAttemptRow(row: CrawlAttemptRow): StoredCrawlAttempt {
  return {
    id: toNumericId(row.id),
    urlId: toNumericId(row.url_id),
    workerId: row.worker_id,
    httpStatus: row.http_status,
    durationMs: row.duration_ms,
    error: row.error,
    attemptedAt: new Date(row.attempted_at),
  };
}

export class DocumentRepository {
  constructor(private readonly pool: TransactionPool) {}

  async upsertUrl(
    db: Queryable,
    input: {
      websiteId: string;
      url: string;
      normalizedUrl: string;
      status: UrlStatus;
      depth: number;
      discoveredFromUrlId?: number | null;
    }
  ): Promise<number> {
    const result = await db.query<{ id: string | number }>(
      `
        INSERT INTO urls (website_id, url, normalized_url, status, depth, discovered_from)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (website_id, normalized_url)
        DO UPDATE SET
          url = EXCLUDED.url,
          status = EXCLUDED.status,
          depth = LEAST(urls.depth, EXCLUDED.depth),
          updated_at = NOW()
        RETURNING id
      `,
      [
        input.websiteId,
        input.url,
        input.normalizedUrl,
        input.status,
        input.depth,
        input.discoveredFromUrlId ?? null,
      ]
    );
    return toNumericId(result.rows[0].id);
  }

  async recordCrawlAttempt(input: RecordCrawlAttemptInput): Promise<StoredCrawlAttempt> {
    return withTransaction(this.pool, async (client) => {
      const urlId = await this.upsertUrl(client, {
        websiteId: input.websiteId,
        url: input.url,
        normalizedUrl: input.normalizedUrl,
        status: input.status,
        depth: input.depth,
      });

      const attemptRes = await client.query<CrawlAttemptRow>(
        `
          INSERT INTO crawl_attempts (url_id, worker_id, http_status, duration_ms, error)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING *
        `,
        [
          urlId,
          input.workerId,
          input.httpStatus ?? null,
          input.durationMs,
          input.error ?? null,
        ]
      );

      return mapAttemptRow(attemptRes.rows[0]);
    });
  }

  async saveDocument(input: SaveDocumentInput): Promise<SaveDocumentResult> {
    const fetchedAt = input.fetchedAt ?? new Date();

    return withTransaction(this.pool, async (client) => {
      const urlId = await this.upsertUrl(client, {
        websiteId: input.websiteId,
        url: input.url,
        normalizedUrl: input.normalizedUrl,
        status: UrlStatus.COMPLETED,
        depth: input.depth,
        discoveredFromUrlId: input.discoveredFromUrlId,
      });

      const existingRes = await client.query<{
        id: string | number;
        content_hash: string;
      }>('SELECT id, content_hash FROM documents WHERE url_id = $1', [urlId]);

      const existing = existingRes.rows[0];
      if (existing && existing.content_hash === input.contentHash) {
        const existingId = toNumericId(existing.id);
        await client.query(
          `
            UPDATE documents
            SET http_status = $2, fetched_at = $3, updated_at = NOW()
            WHERE id = $1
          `,
          [existingId, input.httpStatus, fetchedAt]
        );
        return { outcome: 'UNCHANGED', urlId, documentId: existingId };
      }

      const docRes = await client.query<{ id: string | number }>(
        `
          INSERT INTO documents (
            url_id, canonical_url, title, description, headings, content,
            content_hash, sim_hash, content_length, word_count, http_status,
            index_status, fetched_at, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'PENDING_INDEX', $12, NOW())
          ON CONFLICT (url_id)
          DO UPDATE SET
            canonical_url = EXCLUDED.canonical_url,
            title = EXCLUDED.title,
            description = EXCLUDED.description,
            headings = EXCLUDED.headings,
            content = EXCLUDED.content,
            content_hash = EXCLUDED.content_hash,
            sim_hash = EXCLUDED.sim_hash,
            content_length = EXCLUDED.content_length,
            word_count = EXCLUDED.word_count,
            http_status = EXCLUDED.http_status,
            index_status = 'PENDING_INDEX',
            fetched_at = EXCLUDED.fetched_at,
            updated_at = NOW()
          RETURNING id
        `,
        [
          urlId,
          input.canonicalUrl ?? input.normalizedUrl,
          input.title,
          input.description ?? '',
          input.headings,
          input.content,
          input.contentHash,
          input.simHash,
          input.contentLength,
          input.wordCount,
          input.httpStatus,
          fetchedAt,
        ]
      );

      const documentId = toNumericId(docRes.rows[0].id);

      await client.query('DELETE FROM document_links WHERE source_document_id = $1', [
        documentId,
      ]);

      const uniqueLinks = Array.from(new Set(input.links));
      if (uniqueLinks.length > 0) {
        await client.query(
          `
            INSERT INTO document_links (source_document_id, target_url)
            SELECT $1, target
            FROM UNNEST($2::text[]) AS target
            ON CONFLICT DO NOTHING
          `,
          [documentId, uniqueLinks]
        );
      }

      const eventType = existing ? 'DOCUMENT_UPDATED' : 'DOCUMENT_CREATED';
      await client.query(
        `
          INSERT INTO index_outbox (aggregate_type, aggregate_id, event_type, payload, status)
          VALUES ('DOCUMENT', $1, $2, $3::jsonb, 'PENDING')
        `,
        [
          documentId,
          eventType,
          JSON.stringify({
            documentId,
            urlId,
            websiteId: input.websiteId,
            contentHash: input.contentHash,
          }),
        ]
      );

      return {
        outcome: existing ? 'UPDATED' : 'CREATED',
        urlId,
        documentId,
      };
    });
  }

  async findDocumentById(documentId: number): Promise<StoredDocument | null> {
    const result = await this.pool.query<DocumentRow>(
      'SELECT * FROM documents WHERE id = $1',
      [documentId]
    );
    return result.rows[0] ? mapDocumentRow(result.rows[0]) : null;
  }

  async findPendingIndexDocuments(limit = 100): Promise<StoredDocument[]> {
    const result = await this.pool.query<DocumentRow>(
      `
        SELECT * FROM documents
        WHERE index_status = 'PENDING_INDEX'
        ORDER BY updated_at ASC, id ASC
        LIMIT $1
      `,
      [limit]
    );
    return result.rows.map(mapDocumentRow);
  }

  async markDocumentIndexed(documentId: number): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `
          UPDATE documents
          SET index_status = 'INDEXED', indexed_at = NOW(), updated_at = NOW()
          WHERE id = $1
        `,
        [documentId]
      );
      await client.query(
        `
          UPDATE index_outbox
          SET status = 'PROCESSED', processed_at = NOW()
          WHERE aggregate_type = 'DOCUMENT' AND aggregate_id = $1 AND status = 'PENDING'
        `,
        [documentId]
      );
    });
  }

  async getCrawlAttempts(urlId: number): Promise<StoredCrawlAttempt[]> {
    const result = await this.pool.query<CrawlAttemptRow>(
      `
        SELECT * FROM crawl_attempts
        WHERE url_id = $1
        ORDER BY attempted_at DESC, id DESC
      `,
      [urlId]
    );
    return result.rows.map(mapAttemptRow);
  }
}
