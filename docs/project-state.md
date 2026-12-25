# CrawlScope Project State

## Current Status
- **Current Phase:** Phase 2 — Persistent URL Frontier (Implemented; unit tests verified, Redis integration tests ready)
- **Next Recommended Step:** Run Phase 2 Redis integration tests with Docker (`docker compose up -d` then `npm run --workspace=@crawlscope/crawler test:integration`), then proceed to Phase 3 — Concurrent Crawler Workers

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

## Pending Phases
- Phase 3: Concurrent crawler workers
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
