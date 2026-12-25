CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS websites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  base_url TEXT NOT NULL,
  allowed_domains TEXT[] NOT NULL,
  seed_urls TEXT[] NOT NULL,
  max_depth INT NOT NULL DEFAULT 3,
  max_pages INT NOT NULL DEFAULT 1000,
  max_concurrency_per_domain INT NOT NULL DEFAULT 2,
  crawl_delay_ms INT NOT NULL DEFAULT 1000,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS crawl_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  pages_crawled INT NOT NULL DEFAULT 0,
  pages_failed INT NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS urls (
  id BIGSERIAL PRIMARY KEY,
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'DISCOVERED',
  depth INT NOT NULL DEFAULT 0,
  discovered_from BIGINT REFERENCES urls(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_urls_website_normalized UNIQUE (website_id, normalized_url)
);

CREATE TABLE IF NOT EXISTS documents (
  id BIGSERIAL PRIMARY KEY,
  url_id BIGINT NOT NULL UNIQUE REFERENCES urls(id) ON DELETE CASCADE,
  canonical_url TEXT,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  headings TEXT[] NOT NULL DEFAULT '{}',
  content TEXT NOT NULL DEFAULT '',
  content_hash VARCHAR(64) NOT NULL,
  sim_hash VARCHAR(16) NOT NULL DEFAULT '0000000000000000',
  content_length INT NOT NULL DEFAULT 0,
  word_count INT NOT NULL DEFAULT 0,
  http_status INT NOT NULL DEFAULT 200,
  index_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_INDEX',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  indexed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS crawl_attempts (
  id BIGSERIAL PRIMARY KEY,
  url_id BIGINT NOT NULL REFERENCES urls(id) ON DELETE CASCADE,
  worker_id VARCHAR(128) NOT NULL,
  http_status INT,
  duration_ms INT NOT NULL DEFAULT 0,
  error TEXT,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS document_links (
  id BIGSERIAL PRIMARY KEY,
  source_document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  target_url TEXT NOT NULL,
  CONSTRAINT uq_document_links_source_target UNIQUE (source_document_id, target_url)
);

CREATE TABLE IF NOT EXISTS index_outbox (
  id BIGSERIAL PRIMARY KEY,
  aggregate_type VARCHAR(64) NOT NULL,
  aggregate_id BIGINT NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_urls_website_status ON urls (website_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_index_status ON documents (index_status);
CREATE INDEX IF NOT EXISTS idx_documents_content_hash ON documents (content_hash);
CREATE INDEX IF NOT EXISTS idx_crawl_attempts_url_attempted ON crawl_attempts (url_id, attempted_at DESC);
CREATE INDEX IF NOT EXISTS idx_index_outbox_status_created ON index_outbox (status, created_at);
