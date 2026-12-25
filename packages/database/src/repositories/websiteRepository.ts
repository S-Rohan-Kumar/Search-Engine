import type { WebsiteConfig } from '@crawlscope/shared-types';
import type { Queryable } from '../pool.js';

export interface CreateWebsiteInput {
  name: string;
  baseUrl: string;
  allowedDomains: string[];
  seedUrls: string[];
  maxDepth?: number;
  maxPages?: number;
  maxConcurrencyPerDomain?: number;
  crawlDelayMs?: number;
  isActive?: boolean;
}

export interface UpdateWebsiteInput {
  name?: string;
  baseUrl?: string;
  allowedDomains?: string[];
  seedUrls?: string[];
  maxDepth?: number;
  maxPages?: number;
  maxConcurrencyPerDomain?: number;
  crawlDelayMs?: number;
  isActive?: boolean;
}

interface WebsiteRow {
  id: string;
  name: string;
  base_url: string;
  allowed_domains: string[];
  seed_urls: string[];
  max_depth: number;
  max_pages: number;
  max_concurrency_per_domain: number;
  crawl_delay_ms: number;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapWebsiteRow(row: WebsiteRow): WebsiteConfig {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    allowedDomains: row.allowed_domains,
    seedUrls: row.seed_urls,
    maxDepth: row.max_depth,
    maxPages: row.max_pages,
    maxConcurrencyPerDomain: row.max_concurrency_per_domain,
    crawlDelayMs: row.crawl_delay_ms,
    isActive: row.is_active,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export class WebsiteRepository {
  constructor(private readonly db: Queryable) {}

  async create(input: CreateWebsiteInput): Promise<WebsiteConfig> {
    const result = await this.db.query<WebsiteRow>(
      `
        INSERT INTO websites (
          name, base_url, allowed_domains, seed_urls,
          max_depth, max_pages, max_concurrency_per_domain, crawl_delay_ms, is_active
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `,
      [
        input.name,
        input.baseUrl,
        input.allowedDomains,
        input.seedUrls,
        input.maxDepth ?? 3,
        input.maxPages ?? 1000,
        input.maxConcurrencyPerDomain ?? 2,
        input.crawlDelayMs ?? 1000,
        input.isActive ?? true,
      ]
    );
    return mapWebsiteRow(result.rows[0]);
  }

  async findById(id: string): Promise<WebsiteConfig | null> {
    const result = await this.db.query<WebsiteRow>(
      'SELECT * FROM websites WHERE id = $1',
      [id]
    );
    return result.rows[0] ? mapWebsiteRow(result.rows[0]) : null;
  }

  async list(onlyActive = false): Promise<WebsiteConfig[]> {
    const query = onlyActive
      ? 'SELECT * FROM websites WHERE is_active = TRUE ORDER BY created_at DESC'
      : 'SELECT * FROM websites ORDER BY created_at DESC';
    const result = await this.db.query<WebsiteRow>(query);
    return result.rows.map(mapWebsiteRow);
  }

  async update(id: string, input: UpdateWebsiteInput): Promise<WebsiteConfig | null> {
    const existing = await this.findById(id);
    if (!existing) {
      return null;
    }

    const result = await this.db.query<WebsiteRow>(
      `
        UPDATE websites
        SET
          name = $2,
          base_url = $3,
          allowed_domains = $4,
          seed_urls = $5,
          max_depth = $6,
          max_pages = $7,
          max_concurrency_per_domain = $8,
          crawl_delay_ms = $9,
          is_active = $10,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
      `,
      [
        id,
        input.name ?? existing.name,
        input.baseUrl ?? existing.baseUrl,
        input.allowedDomains ?? existing.allowedDomains,
        input.seedUrls ?? existing.seedUrls,
        input.maxDepth ?? existing.maxDepth,
        input.maxPages ?? existing.maxPages,
        input.maxConcurrencyPerDomain ?? existing.maxConcurrencyPerDomain,
        input.crawlDelayMs ?? existing.crawlDelayMs,
        input.isActive ?? existing.isActive,
      ]
    );
    return result.rows[0] ? mapWebsiteRow(result.rows[0]) : null;
  }

  async remove(id: string): Promise<boolean> {
    const result = await this.db.query('DELETE FROM websites WHERE id = $1', [id]);
    return (result.rowCount ?? 0) > 0;
  }
}
