# CrawlScope

CrawlScope is a miniature developer-focused search engine built from first principles using a hybrid TypeScript + C++20 modular monolith architecture.

## Architecture

- `apps/api`: Node.js + Express REST API and deep health probes
- `apps/web`: React + Tailwind search and admin UI (Phase 10)
- `services/crawler`: Node.js crawler workers and frontier coordination
- `services/indexer`: Document extraction and indexing pipeline
- `services/search-engine`: C++20 inverted index, query engine, and BM25 ranking core (CMake + GoogleTest)
- `packages/shared-types`: Shared TypeScript domain contracts
- `packages/config`: Shared environment loading and structured JSON logging
- `infrastructure/`: Docker and monitoring configurations
- `docs/`: Architecture docs, ADRs, and persistent project state

## Prerequisites

- Node.js >= 20 and npm >= 10
- Docker and Docker Compose
- C++20 compiler (`g++` / GCC or MSVC) and CMake >= 3.20

## Quick Start

### 1. Environment Setup

```powershell
Copy-Item .env.example .env
```

### 2. Start PostgreSQL & Redis

```powershell
docker compose up -d
docker compose ps
```

PostgreSQL is exposed on `localhost:5433` and Redis on `localhost:6379`.

### 3. Install & Build TypeScript Workspaces

```powershell
npm install
npm run build
```

### 4. Run Services

```powershell
npm run --workspace=@crawlscope/api dev
npm run --workspace=@crawlscope/crawler dev
```

Verify API health:

```powershell
curl http://localhost:4000/health
```

### 5. Build & Test C++20 Search Core

```powershell
cmake -S services/search-engine -B services/search-engine/build -G Ninja -DCMAKE_CXX_COMPILER="C:/msys64/ucrt64/bin/g++.exe"
cmake --build services/search-engine/build
.\services\search-engine\build\crawlscope_search.exe
ctest --test-dir services/search-engine/build --output-on-failure
```
