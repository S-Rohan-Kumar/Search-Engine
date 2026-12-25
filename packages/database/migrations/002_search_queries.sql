CREATE TABLE IF NOT EXISTS search_queries (
  id BIGSERIAL PRIMARY KEY,
  query_text TEXT NOT NULL,
  normalized_query TEXT NOT NULL,
  result_count INT NOT NULL DEFAULT 0,
  took_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  domain_filter TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_queries_created_at ON search_queries (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_search_queries_normalized ON search_queries (normalized_query);
