# CrawlScope Project State

## Current Status
- **Current Phase:** Phase 11 — Reliability, Observability, and Security (Completed; builds & unit tests verified)
- **Next Recommended Step:** Phase 12 — Performance Optimization and Deployment (Top-K retrieval, query cache, posting skip pointers, benchmark harness, production Dockerfiles, GitHub Actions CI)

## Completed Features
- **Phase 0:**
  - Monorepo directory skeleton and `.gitignore`
  - Root npm workspaces and strict `tsconfig.base.json`
  - Docker Compose infrastructure for PostgreSQL 16 (host port `5433`) and Redis 7 (host port `6379`) with health checks
  - `@crawlscope/shared-types` domain contracts and health telemetry interfaces
  - `@crawlscope/config` typed environment loader and structured JSON logger
  - `@crawlscope/api` Express REST service with deep `/health` checks against PostgreSQL and Redis
  - `@crawlscope/crawler` worker skeleton with unique worker ID, Redis connectivity, and `SIGINT`/`SIGTERM` graceful shutdown
  - C++20 `search_core` library, `crawlscope_search` CLI, and GoogleTest unit suite via CMake + Ninja
  - ADR 0001 and root `README.md`
- **Phase 1:**
  - URL resolution, canonical normalization, and domain allowlist validation (`services/crawler/src/url.ts`)
  - HTTP fetcher with `AbortController` timeouts, streaming byte limits, MIME filtering, and manual redirect domain validation (`services/crawler/src/fetcher.ts`)
  - Cheerio HTML parser & deduplicated link extractor with `<base href>` support (`services/crawler/src/extractor.ts`)
  - Single-process BFS crawler with `maxDepth`, `maxPages`, cycle avoidance, and CLI runner (`services/crawler/src/bfsCrawler.ts`, `services/crawler/src/crawlCli.ts`)
  - Vitest test suite covering URL normalization, HTTP fetch edge cases, HTML extraction, and BFS traversal
- **Phase 2:**
  - Documented Redis key layout, score semantics, state machine, and fencing tokens (`docs/architecture/url-frontier.md`)
  - Frontier key builder and policy helpers (`services/crawler/src/frontier/keys.ts`, `services/crawler/src/frontier/policy.ts`)
  - Atomic Redis Lua scripts for discovery, claiming with domain scheduling, lease renewal, completion, failure backoff, and expired-lease recovery (`services/crawler/src/frontier/luaScripts.ts`)
  - `RedisUrlFrontier` client and CLI (`services/crawler/src/frontier/redisFrontier.ts`, `services/crawler/src/frontierCli.ts`)
  - Unit tests (`services/crawler/tests/frontierUnit.test.ts`) and Redis integration tests (`services/crawler/tests/frontier.integration.test.ts`)
- **Phase 3:**
  - Distributed per-domain in-flight concurrency tracking in Redis Lua scripts (`{prefix}:domain:inflight`)
  - `CrawlWorker` concurrent worker pool with lease renewal, expired-lease recovery, depth/page bounds, and graceful in-flight draining (`services/crawler/src/worker/crawlWorker.ts`)
  - `WorkerRegistry` heartbeat tracking (`services/crawler/src/worker/workerRegistry.ts`)
  - BullMQ `CrawlJobQueue` for `SEED_CRAWL` and `RECOVER_LEASES` orchestration jobs (`services/crawler/src/worker/crawlQueue.ts`)
  - Worker service entrypoint (`services/crawler/src/index.ts`) and unit/integration tests (`services/crawler/tests/workerUnit.test.ts`, `services/crawler/tests/worker.integration.test.ts`)
- **Phase 4:**
  - `@crawlscope/indexer` package setup (`services/indexer/package.json`, `services/indexer/tsconfig.json`)
  - Unicode NFKC text normalizer and token extractor (`services/indexer/src/textNormalizer.ts`)
  - Exact SHA-256 content hashing and 64-bit FNV-1a SimHash near-duplicate detector (`services/indexer/src/fingerprint.ts`)
  - Boilerplate-removing HTML document processor preserving block spacing, canonical URLs, headings, and outgoing links (`services/indexer/src/documentProcessor.ts`)
  - Vitest suite covering normalization, SimHash, boilerplate stripping, canonicalization, and malformed HTML (`services/indexer/tests/*.test.ts`)
- **Phase 5:**
  - `@crawlscope/database` package setup (`packages/database/package.json`, `packages/database/tsconfig.json`)
  - Relational SQL schema & idempotent migrator (`packages/database/migrations/001_initial_schema.sql`, `packages/database/src/migrator.ts`, `packages/database/src/migrateCli.ts`)
  - `WebsiteRepository` CRUD (`packages/database/src/repositories/websiteRepository.ts`)
  - `DocumentRepository` with transactional URL/document UPSERT, SHA-256 unchanged skipping, `PENDING_INDEX` tracking, `crawl_attempts`, `document_links`, and `index_outbox` (`packages/database/src/repositories/documentRepository.ts`)
  - Unit tests (`packages/database/tests/documentRepositoryUnit.test.ts`) and PostgreSQL integration tests (`packages/database/tests/database.integration.test.ts`)
- **Phase 6:**
  - C++20 `Tokenizer` with configurable stop-word filtering and raw-position preservation (`services/search-engine/include/crawlscope/tokenizer.hpp`, `src/tokenizer.cpp`)
  - LEB128 varint encoding/decoding and CRC32 integrity checksum (`services/search-engine/include/crawlscope/varint.hpp`, `src/varint.cpp`)
  - Custom `InvertedIndex` with sorted posting lists, `doc_id` replacement/removal, DF/length/avgdl statistics, and delta+varint `.csidx` binary serialization (`services/search-engine/include/crawlscope/inverted_index.hpp`, `src/inverted_index.cpp`)
  - Binary index specification (`docs/architecture/inverted-index.md`) and GoogleTest suite (`services/search-engine/tests/test_inverted_index.cpp`)
- **Phase 7:**
  - Recursive-descent Boolean & phrase query AST parser supporting `AND`, `OR`, `NOT`, `-`, `()`, `"phrase"`, `site:`, and `domain:` (`services/search-engine/include/crawlscope/query_parser.hpp`, `src/query_parser.cpp`)
  - Posting-list retrieval engine with $O(|A| + |B|)$ sorted intersection/union/difference, positional phrase matching, domain/date filters, and pagination (`services/search-engine/include/crawlscope/query_engine.hpp`, `src/query_engine.cpp`)
  - GoogleTest suite for Boolean queries, phrases, exclusions, filters, pagination, and malformed queries (`services/search-engine/tests/test_query_engine.cpp`)
- **Phase 8:**
  - Separate `title` and `headings` field indexing in `InvertedIndex` and `.csidx` format v3 (`services/search-engine/include/crawlscope/inverted_index.hpp`, `src/inverted_index.cpp`)
  - `Ranker` implementing TF-IDF, BM25 ($k_1=1.2, b=0.75$), multi-field weighted BM25, deterministic tie-breaking, and `ScoreExplanation` (`services/search-engine/include/crawlscope/ranking.hpp`, `src/ranking.cpp`)
  - `LinkGraph` & `PageRankCalculator` with dangling-node probability redistribution and L1 convergence check (`services/search-engine/include/crawlscope/pagerank.hpp`, `src/pagerank.cpp`)
  - `RelevanceEvaluator` with `precision@k`, `recall@k`, `DCG@k`, `NDCG@10`, and multi-query summary (`services/search-engine/include/crawlscope/evaluation.hpp`, `src/evaluation.cpp`)
  - GoogleTest ranking, PageRank, and evaluation suite (`services/search-engine/tests/test_ranking.cpp`)
- **Phase 9:**
  - Sorted posting-list segment merger `InvertedIndex::merge` dropping tombstones across body, title, and headings fields (`services/search-engine/src/inverted_index.cpp`)
  - `SegmentManager` & `IndexSnapshot` supporting immutable `.csidx` segments, atomic `manifest.csmf` publication, tombstone masking on updates/deletes, compaction, global-IDF multi-segment search, and safe file retirement tied to reader snapshot lifetimes (`services/search-engine/include/crawlscope/segment_manager.hpp`, `src/segment_manager.cpp`)
  - GoogleTest segment, compaction, reader-lifetime, and concurrent-thread suite (`services/search-engine/tests/test_segments.cpp`)
- **Phase 10:**
  - Dependency-free JSON parser/serializer and persistent JSON-line IPC server `crawlscope_search_server` (`services/search-engine/include/crawlscope/json.hpp`, `src/json.cpp`, `src/server_main.cpp`, `tests/test_json_protocol.cpp`)
  - `search_queries` schema migration, `CrawlJobRepository`, and `AnalyticsRepository` (`packages/database/migrations/002_search_queries.sql`, `src/repositories/crawlJobRepository.ts`, `src/repositories/analyticsRepository.ts`)
  - Full REST API (`apps/api/src/app.ts`, `src/searchClient.ts`, `src/snippet.ts`, `src/index.ts`, `tests/api.test.ts`) for website management, crawl lifecycle, search with highlighted snippets & score explanations, document inspection, index sync/compaction, and analytics
  - React + Vite + Tailwind CSS + Recharts frontend (`apps/web/src/components/SearchView.tsx`, `AdminView.tsx`, `AnalyticsView.tsx`, `src/api.ts`, `tests/api.test.ts`)
- **Phase 11:**
  - Prometheus exposition `MetricsRegistry` and log secret redaction (`packages/config/src/metrics.ts`, `packages/config/src/index.ts`, `packages/config/tests/metrics.test.ts`)
  - Prometheus + Grafana provisioning & overview dashboard (`infrastructure/monitoring/`, `docker-compose.yml` `monitoring` profile)
  - Dead-letter queue (`{prefix}:dlq`) in Redis frontier Lua scripts (`services/crawler/src/frontier/`)
  - SSRF IPv4/IPv6/DNS-rebinding protection and `robots.txt` parser + cache (`services/crawler/src/security/ssrf.ts`, `robots.ts`, `fetcher.ts`, `crawlWorker.ts`, `tests/security.test.ts`)
  - Admin API key authentication, per-IP sliding-window rate limiter, security headers, and `/metrics` endpoint (`apps/api/src/security.ts`, `apps/api/src/app.ts`, `apps/api/tests/api.test.ts`)

## Pending Phases
- Phase 12: Performance optimization and deployment
- Phase 4: HTML extraction and document processing
- Phase 5: PostgreSQL and document management
- Phase 6: Custom inverted index in C++
- Phase 7: Query processing and retrieval
- Phase 8: Ranking engine (TF-IDF, BM25, PageRank)
- Phase 9: Advanced index architecture (segments and compaction)
- Phase 10: Search API and product interface
- Phase 11: Reliability, observability, and security
- Phase 12: Performance optimization and deployment

## Architecture Decisions
- [0001-hybrid-typescript-cpp-architecture.md](./decisions/0001-hybrid-typescript-cpp-architecture.md)

## Database Schema Changes
- None yet (scheduled for Phase 5).
