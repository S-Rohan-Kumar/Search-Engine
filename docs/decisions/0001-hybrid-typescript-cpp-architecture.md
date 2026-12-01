# ADR 0001: Hybrid TypeScript and C++20 Modular Monolith Architecture

## Status
Accepted

## Context
CrawlScope requires high-throughput asynchronous non-blocking network I/O for crawling web pages, durable relational storage for website configuration and crawl metadata, fast in-memory atomic coordination for the URL frontier, and low-latency cache-friendly execution for inverted indexing and BM25 ranking.

## Decision
1. **TypeScript / Node.js** handles orchestration, REST APIs (`apps/api`), crawler workers (`services/crawler`), and document extraction (`services/indexer`), coordinated in an npm workspaces monorepo with shared packages (`packages/shared-types`, `packages/config`).
2. **C++20** implements the search core (`services/search-engine`) built with CMake and tested with GoogleTest, handling tokenization, inverted indexing, posting-list traversal, and BM25 ranking.
3. **Redis** serves as the transient URL frontier store for atomic claiming, leases, deduplication, and domain scheduling.
4. **PostgreSQL** serves as the durable system of record for websites, URLs, documents, crawl attempts, and index metadata.
5. A **Modular Monolith** layout keeps service boundaries explicit without premature microservices or distributed orchestration overhead.

## Consequences
- **Positive:** Cache-local C++ performance without GC pauses for retrieval and ranking; productive async I/O and HTML parsing in Node.js; clear separation between crawling and querying.
- **Negative:** Requires maintaining both Node.js/TypeScript and CMake/C++20 toolchains locally and in CI.
