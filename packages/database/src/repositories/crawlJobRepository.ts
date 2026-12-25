import type { Queryable } from '../pool.js';

export type CrawlJobStatus = 'PENDING' | 'RUNNING' | 'PAUSED' | 'CANCELLED' | 'COMPLETED' | 'FAILED';

export interface StoredCrawlJob {
  id: string;
  websiteId: string;
  status: CrawlJobStatus;
  pagesCrawled: number;
  pagesFailed: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

interface CrawlJobRow {
  id: string;
  website_id: string;
  status: CrawlJobStatus;
  pages_crawled: number;
  pages_failed: number;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date;
}

function mapCrawlJobRow(row: CrawlJobRow): StoredCrawlJob {
  return {
    id: row.id,
    websiteId: row.website_id,
    status: row.status,
    pagesCrawled: row.pages_crawled,
    pagesFailed: row.pages_failed,
    startedAt: row.started_at ? new Date(row.started_at) : null,
    finishedAt: row.finished_at ? new Date(row.finished_at) : null,
    createdAt: new Date(row.created_at),
  };
}

export class CrawlJobRepository {
  constructor(private readonly db: Queryable) {}

  async create(websiteId: string, status: CrawlJobStatus = 'RUNNING'): Promise<StoredCrawlJob> {
    const result = await this.db.query<CrawlJobRow>(
      `
        INSERT INTO crawl_jobs (website_id, status, started_at)
        VALUES ($1, $2::varchar, CASE WHEN $2::varchar = 'RUNNING' THEN NOW() ELSE NULL END)
        RETURNING *
      `,
      [websiteId, status]
    );
    return mapCrawlJobRow(result.rows[0]);
  }

  async findById(id: string): Promise<StoredCrawlJob | null> {
    const result = await this.db.query<CrawlJobRow>(
      'SELECT * FROM crawl_jobs WHERE id = $1',
      [id]
    );
    return result.rows[0] ? mapCrawlJobRow(result.rows[0]) : null;
  }

  async list(limit = 50): Promise<StoredCrawlJob[]> {
    const result = await this.db.query<CrawlJobRow>(
      'SELECT * FROM crawl_jobs ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    return result.rows.map(mapCrawlJobRow);
  }

  async updateStatus(id: string, status: CrawlJobStatus): Promise<StoredCrawlJob | null> {
    const result = await this.db.query<CrawlJobRow>(
      `
        UPDATE crawl_jobs
        SET
          status = $2::varchar,
          started_at = COALESCE(started_at, CASE WHEN $2::varchar = 'RUNNING' THEN NOW() ELSE NULL END),
          finished_at = CASE WHEN $2::varchar IN ('CANCELLED', 'COMPLETED', 'FAILED') THEN NOW() ELSE finished_at END
        WHERE id = $1
        RETURNING *
      `,
      [id, status]
    );
    return result.rows[0] ? mapCrawlJobRow(result.rows[0]) : null;
  }
}
