import { describe, expect, it } from 'vitest';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import type { TransactionPool } from '../src/pool.js';
import { DocumentRepository } from '../src/repositories/documentRepository.js';

interface RecordedQuery {
  sql: string;
  values?: unknown[];
}

class FakeTransactionPool implements TransactionPool {
  readonly queries: RecordedQuery[] = [];
  released = false;
  private responses: Array<Record<string, unknown>[]> = [];

  queueResponses(rowsList: Array<Record<string, unknown>[]>): void {
    this.responses = [...rowsList];
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>> {
    this.queries.push({ sql: text.replace(/\s+/g, ' ').trim(), values });
    const upper = text.trim().toUpperCase();
    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      return { rows: [], rowCount: 0 } as unknown as QueryResult<R>;
    }
    const nextRows = this.responses.shift() ?? [];
    return {
      rows: nextRows as R[],
      rowCount: nextRows.length,
    } as unknown as QueryResult<R>;
  }

  async connect(): Promise<PoolClient> {
    const self = this;
    return {
      query: self.query.bind(self),
      release: () => {
        self.released = true;
      },
    } as unknown as PoolClient;
  }
}

describe('DocumentRepository unit', () => {
  it('marks document UNCHANGED and skips content update when content_hash matches', async () => {
    const pool = new FakeTransactionPool();
    pool.queueResponses([
      [{ id: 10 }],
      [{ id: 42, content_hash: 'abc123' }],
      [],
    ]);

    const repo = new DocumentRepository(pool);
    const result = await repo.saveDocument({
      websiteId: 'site-1',
      url: 'https://react.dev/learn',
      normalizedUrl: 'https://react.dev/learn',
      depth: 0,
      title: 'Learn',
      headings: ['Learn'],
      content: 'Learn React',
      links: ['https://react.dev/reference'],
      contentHash: 'abc123',
      simHash: '0000000000000001',
      contentLength: 11,
      wordCount: 2,
      httpStatus: 200,
    });

    expect(result).toEqual({ outcome: 'UNCHANGED', urlId: 10, documentId: 42 });
    expect(pool.released).toBe(true);
    expect(pool.queries.map((q) => q.sql)).toContain('BEGIN');
    expect(pool.queries.map((q) => q.sql)).toContain('COMMIT');
    expect(pool.queries.some((q) => q.sql.includes('INSERT INTO index_outbox'))).toBe(false);
  });

  it('inserts new document, deduplicates links, and emits outbox event on CREATED', async () => {
    const pool = new FakeTransactionPool();
    pool.queueResponses([
      [{ id: 11 }],
      [],
      [{ id: 77 }],
      [],
      [],
      [],
    ]);

    const repo = new DocumentRepository(pool);
    const result = await repo.saveDocument({
      websiteId: 'site-1',
      url: 'https://react.dev/hooks',
      normalizedUrl: 'https://react.dev/hooks',
      depth: 1,
      title: 'Hooks',
      headings: ['Hooks'],
      content: 'Hooks guide',
      links: ['https://react.dev/a', 'https://react.dev/a', 'https://react.dev/b'],
      contentHash: 'hash-v1',
      simHash: '0000000000000002',
      contentLength: 11,
      wordCount: 2,
      httpStatus: 200,
    });

    expect(result).toEqual({ outcome: 'CREATED', urlId: 11, documentId: 77 });
    const linkInsert = pool.queries.find((q) => q.sql.includes('INSERT INTO document_links'));
    expect(linkInsert?.values?.[1]).toEqual(['https://react.dev/a', 'https://react.dev/b']);
    const outboxInsert = pool.queries.find((q) => q.sql.includes('INSERT INTO index_outbox'));
    expect(outboxInsert?.values?.[1]).toBe('DOCUMENT_CREATED');
  });

  it('rolls back transaction and releases client when a query throws', async () => {
    const pool = new FakeTransactionPool();
    pool.query = async (text: string) => {
      pool.queries.push({ sql: text.replace(/\s+/g, ' ').trim() });
      if (text.includes('INSERT INTO urls')) {
        throw new Error('db failure');
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<QueryResultRow>;
    };

    const repo = new DocumentRepository(pool);
    await expect(
      repo.saveDocument({
        websiteId: 'site-1',
        url: 'https://react.dev/err',
        normalizedUrl: 'https://react.dev/err',
        depth: 0,
        title: 'Err',
        headings: [],
        content: '',
        links: [],
        contentHash: 'h',
        simHash: '0000000000000000',
        contentLength: 0,
        wordCount: 0,
        httpStatus: 200,
      })
    ).rejects.toThrow('db failure');

    expect(pool.queries.map((q) => q.sql)).toContain('ROLLBACK');
    expect(pool.released).toBe(true);
  });
});
