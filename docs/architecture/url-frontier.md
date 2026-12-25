# Persistent URL Frontier Architecture (Phase 2)

## Overview
The URL Frontier coordinates URL discovery, deduplication, prioritization, per-domain politeness scheduling, lease-based worker claims, retries with exponential backoff, and crash recovery across restarts using Redis.

## Redis Key Layout

All keys are scoped under a configurable prefix (default: `frontier`).

| Key | Redis Type | Member / Field | Score / Value | Purpose |
| --- | --- | --- | --- | --- |
| `{prefix}:dedup` | `SET` | `normalizedUrl` | — | Atomic duplicate discovery prevention (`SADD`) |
| `{prefix}:pending` | `ZSET` | `normalizedUrl` | `priority + (seq * 1e-9)` | Priority-ordered ready queue (lower score = higher priority, FIFO tie-break) |
| `{prefix}:processing` | `ZSET` | `normalizedUrl` | `leaseExpiresAtMs` | Currently claimed URLs ordered by lease expiration timestamp |
| `{prefix}:retry` | `ZSET` | `normalizedUrl` | `eligibleAtMs` | URLs in `RETRY_WAIT` waiting for exponential backoff |
| `{prefix}:completed` | `SET` | `normalizedUrl` | — | Successfully crawled URLs |
| `{prefix}:failed` | `SET` | `normalizedUrl` | — | Permanently failed URLs after retry exhaustion |
| `{prefix}:domain:next_allowed` | `ZSET` | `hostname` | `nextAllowedAtMs` | Earliest timestamp the domain may be crawled next |
| `{prefix}:domain:inflight` | `HASH` | `hostname` | integer count | Active in-flight claims per domain for distributed concurrency limits |
| `{prefix}:workers` | `HASH` | `workerId` | JSON `WorkerStatusRecord` | Worker registration, active task count, and heartbeat timestamps |
| `{prefix}:meta` | `HASH` | `normalizedUrl` | JSON `FrontierUrlRecord` | Per-URL state, depth, priority, retry counts, fencing lease token, errors |
| `{prefix}:seq` | `STRING` | — | monotonic integer | Global sequence counter for deterministic FIFO ordering within equal priority |

## State Machine

```text
DISCOVERED -> PENDING -> PROCESSING -> COMPLETED
                            |
                            +-> RETRY_WAIT -> PENDING (when nowMs >= eligibleAtMs)
                            |
                            +-> FAILED (when retryCount > maxRetries)
```

## Atomicity & Fencing Tokens

1. **Atomic Discovery:** `SADD {prefix}:dedup` + `ZADD {prefix}:pending` + `HSET {prefix}:meta` execute inside one Redis Lua script.
2. **Atomic Claiming:** `claimNext` promotes ready `RETRY_WAIT` entries, scans `{prefix}:pending` in priority order, checks `{prefix}:domain:next_allowed`, moves the selected URL to `{prefix}:processing`, updates `domain:next_allowed`, and assigns a fresh `leaseToken`.
3. **Fencing Tokens:** `renewLease`, `markCompleted`, and `markFailed` verify `meta.leaseToken` matches the caller's token and `meta.status === 'PROCESSING'`. If a worker stalls past its lease and another worker claims the URL, the stale worker's late completion or renewal is rejected.
