# CrawlScope

CrawlScope is a domain-controlled search engine built from first principles using a hybrid **TypeScript / Node.js** + **C++20** modular monolith architecture. It crawls configured technical documentation sites, extracts and fingerprints content, persists metadata in PostgreSQL, coordinates distributed workers via a Redis URL frontier, and indexes/ranks documents with a custom segmented inverted index in C++.

---

## Key Capabilities

- **Concurrent Web Crawler (`services/crawler`)**: BFS and distributed multi-worker crawling with canonical URL normalization, streaming byte limits, manual redirect domain validation, `robots.txt` policy caching, and SSRF protection (blocking private/loopback/link-local IPs and DNS rebinding).
- **Persistent URL Frontier (`services/crawler/src/frontier`)**: Atomic Redis Lua scripts for URL deduplication, priority scheduling, per-domain politeness delays and concurrency caps, expiring worker leases with fencing tokens, exponential backoff retries, expired-lease recovery, dead-letter queue (`dlq`), and BullMQ orchestration jobs.
- **HTML Extraction & Fingerprinting (`services/indexer`)**: Cheerio-based DOM boilerplate removal, Unicode NFKC text normalization, SHA-256 exact deduplication, and 64-bit SimHash near-duplicate detection.
- **Relational Persistence (`packages/database`)**: PostgreSQL schema migrations and transactional repositories for websites, crawl jobs, URLs, documents, outgoing links, crawl attempts, index outbox events, and search query analytics.
- **C++20 Search Core (`services/search-engine`)**:
  - Custom inverted index across `body`, `title`, and `headings` fields with stop-word filtering and raw-position preservation.
  - Delta + LEB128 varint compressed `.csidx` binary segments with CRC32 corruption verification.
  - Immutable segment architecture (`SegmentManager`) with atomic `manifest.csmf` versioning, tombstones, sorted posting-list compaction, and reader-snapshot lifetime management.
  - Recursive-descent Boolean & phrase query parser (`AND`, `OR`, `NOT`, `-`, `()`, `"phrase"`, `site:`, `domain:`, date/domain filters, pagination).
  - TF-IDF, BM25, multi-field weighted BM25, link-graph PageRank (with dangling-node redistribution), explainable score breakdowns, and `NDCG@10` evaluation.
  - Persistent JSON-line IPC server (`crawlscope_search_server`).
- **REST API & Product UI (`apps/api`, `apps/web`)**:
  - Express API for website management, crawl lifecycle (`start`, `pause`, `resume`, `cancel`), search with highlighted `<mark>` snippets, document inspection, automatic background index syncing, segment compaction, `/health`, and Prometheus `/metrics`.
  - React + Tailwind CSS + Recharts interface featuring Search (autocomplete, history, filters, score explanations, document inspector), Crawler Admin, and Analytics.
- **Observability & Security (`packages/config`, `infrastructure/monitoring`)**: Structured JSON logging with secret redaction, Prometheus metrics registry, Grafana dashboard provisioning, admin API key auth, per-IP rate limiting, and security headers.

---

## Repository Layout

```text
crawlscope/
├── apps/
│   ├── api/                 # Express REST API, IPC search client, auth & rate limiting
│   └── web/                 # React + Vite + Tailwind + Recharts UI
├── services/
│   ├── crawler/             # Fetcher, URL normalizer, Redis frontier, workers, SSRF/robots
│   ├── indexer/             # HTML boilerplate removal, Unicode normalizer, SHA-256 & SimHash
│   └── search-engine/       # C++20 inverted index, segments, query engine, BM25, PageRank
├── packages/
│   ├── config/              # Environment loader, redacted JSON logger, Prometheus registry
│   ├── database/            # PostgreSQL pool, migrations, repositories
│   └── shared-types/        # Shared TypeScript domain contracts
├── infrastructure/
│   └── monitoring/          # Prometheus scrape config & Grafana dashboard provisioning
├── docs/
│   ├── architecture/        # Frontier & binary index format specifications
│   ├── decisions/           # Architecture Decision Records (ADRs)
│   └── project-state.md     # Persistent phase tracking
├── docker-compose.yml       # PostgreSQL 16, Redis 7, optional Prometheus & Grafana
└── package.json             # npm workspaces root
```

---

## Prerequisites

- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **Docker** and **Docker Compose**
- **C++20 compiler** (`g++` / GCC or MSVC) and **CMake** `>= 3.20` (with Ninja or Make)

---

## Quick Start

### 1. Configure Environment

```powershell
Copy-Item .env.example .env
```

### 2. Start PostgreSQL & Redis

```powershell
docker compose up -d
docker compose ps
```

PostgreSQL listens on `localhost:5433` and Redis on `localhost:6379`.

### 3. Build C++20 Search Core & Server

```powershell
cmake -S services/search-engine -B services/search-engine/build -G Ninja -DCMAKE_CXX_COMPILER="C:/msys64/ucrt64/bin/g++.exe"
cmake --build services/search-engine/build
```

### 4. Install Dependencies, Migrate Database & Build Workspaces

```powershell
npm install
npm run build
npm run --workspace=@crawlscope/database migrate
```

### 5. Run the Full Stack

Open three terminals in the repository root:

```powershell
npm run --workspace=@crawlscope/api dev
```

```powershell
npm run --workspace=@crawlscope/crawler worker
```

```powershell
npm run --workspace=@crawlscope/web dev
```

- **Web Dashboard:** `http://localhost:5173`
- **API Health:** `http://localhost:4000/health`
- **Prometheus Metrics:** `http://localhost:4000/metrics`

### 6. Optional Monitoring Stack (Prometheus & Grafana)

```powershell
docker compose --profile monitoring up -d
```

- **Prometheus:** `http://localhost:9090`
- **Grafana:** `http://localhost:3001` (`admin` / `crawlscope_admin`)

---

## Testing

### Unit Tests (No Docker Required)

```powershell
npm test
ctest --test-dir services/search-engine/build --output-on-failure
```

### Live Database & Redis Integration Tests (Requires Docker)

```powershell
npm run --workspace=@crawlscope/database test:integration
npm run --workspace=@crawlscope/crawler test:integration
```

### Standalone BFS Crawler CLI

```powershell
npm run --workspace=@crawlscope/crawler crawl -- https://react.dev/learn 1 5
```

---

## Core API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Deep PostgreSQL & Redis health check |
| `GET` | `/metrics` | Prometheus metrics exposition |
| `POST` | `/api/websites` | Register a website configuration |
| `GET` | `/api/websites` | List configured websites |
| `POST` | `/api/crawls` | Seed frontier and start a crawl job |
| `POST` | `/api/crawls/:id/pause` | Pause an active crawl job |
| `POST` | `/api/crawls/:id/resume` | Resume a paused crawl job |
| `GET` | `/api/search` | Query C++ search core with snippets & explanations |
| `GET` | `/api/documents/:id` | Inspect stored document, fingerprints & crawl history |
| `GET` | `/api/index/stats` | View segment, document, and tombstone counts |
| `POST` | `/api/index/sync` | Sync `PENDING_INDEX` documents into C++ segments |
| `POST` | `/api/index/compact` | Merge segments and drop tombstones |
| `GET` | `/api/analytics` | Corpus, search latency percentiles, frontier & worker stats |
