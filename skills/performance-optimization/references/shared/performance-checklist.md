# Backend Performance Checklist

Quick reference checklist for backend service, API, and database performance. Use alongside the `performance-optimization` skill.

## Table of Contents

- [Service Latency and Throughput Targets](#service-latency-and-throughput-targets)
- [Latency Diagnosis](#latency-diagnosis)
- [Database Checklist](#database-checklist)
- [API and Runtime Checklist](#api-and-runtime-checklist)
- [Infrastructure Checklist](#infrastructure-checklist)
- [Caching Strategies](#caching-strategies)
- [Measurement Commands](#measurement-commands)
- [Common Anti-Patterns](#common-anti-patterns)

## Service Latency and Throughput Targets

Default starting budgets when the spec does not define stricter SLOs (measure and calibrate to your workload):

| Metric | Good | Needs Work | Poor |
|--------|------|------------|------|
| Read endpoint latency (p95) | ≤ 100ms | ≤ 300ms | > 300ms |
| Write endpoint latency (p95) | ≤ 200ms | ≤ 500ms | > 500ms |
| Tail latency ratio (p99 / p50) | ≤ 3× | ≤ 6× | > 6× |
| Database query duration (p95) | ≤ 20ms | ≤ 100ms | > 100ms |
| Connection pool wait time (p95) | ≤ 5ms | ≤ 25ms | > 25ms |
| 5xx error rate under peak load | < 0.1% | < 1.0% | ≥ 1.0% |

## Latency Diagnosis

When an endpoint exceeds its p95/p99 budget, decompose the trace before touching code:

- [ ] **TLS / load balancer queue** slow → check upstream keep-alive pooling, connection limits, and pod readiness
- [ ] **Middleware / auth** slow → verify JWKS keys are cached in memory (not fetched per request) and session lookups hit a fast store
- [ ] **Database execution** slow → run `EXPLAIN (ANALYZE, BUFFERS)`, inspect query count per request (N+1), and check pool wait duration
- [ ] **Downstream HTTP/gRPC dependency** slow → check timeouts, parallel fan-out vs. sequential awaits, and retry amplification
- [ ] **Runtime CPU / GC / serialization** slow → capture a CPU flame graph and allocation profile under load

## Database Checklist

### Queries and Pagination
- [ ] No N+1 query patterns (use joins, `INCLUDE` / eager loading, or batched `IN` / `ANY($1)` queries)
- [ ] List endpoints paginated with a hard upper `LIMIT` (prefer keyset/cursor pagination on large tables; never `SELECT * FROM table`)
- [ ] Projections select only required columns (avoid fetching large JSONB/TEXT blobs on list queries)
- [ ] Slow query logging enabled (`log_min_duration_statement` or APM slow-query capture)
- [ ] Prepared statements / parameterized queries reused where the driver supports them

### Query Plans
- [ ] `EXPLAIN (ANALYZE, BUFFERS)` captured **before** the fix, not just after — it is the baseline
- [ ] `Seq Scan` on a large table understood: index missing, unusable, or genuinely cheaper
- [ ] Estimated vs actual `rows=` within an order of magnitude (if not, run `ANALYZE` before touching indexes)
- [ ] No `Sort` node on a large result set that a composite index could absorb
- [ ] Plan re-checked after the change — an index that did not improve the plan gets reverted

### Index Strategy
- [ ] Composite index column order is equality first, then range/sort
- [ ] Index covers the query shape (filter + sort), not just one column in isolation
- [ ] Covering index (`INCLUDE (...)`) considered for hot read paths (index-only scan avoids heap fetch)
- [ ] Not indexing low-selectivity columns *for the dominant value*; a partial index still serves the rare-value query (`WHERE status = 'failed'`)
- [ ] Expression index used where the query applies a function (`lower(email)`)
- [ ] Full-text or trigram (`pg_trgm`) index used for leading-wildcard search, not a B-tree
- [ ] Write cost measured on write-heavy tables (every index taxes every `INSERT`/`UPDATE`)
- [ ] Unused and duplicate indexes dropped (`pg_stat_user_indexes` audit)

### Connection Pooling
- [ ] One pool per process, not per request or per handler
- [ ] `instances × pool max` stays under the database's `max_connections` (with headroom for migrations and ops)
- [ ] Acquire timeout configured (`connectionTimeoutMillis`, HikariCP `connectionTimeout`, `Npgsql` `Timeout`) so exhaustion fails fast instead of queueing forever
- [ ] Exhaustion diagnosed before resizing: find what holds connections (long transactions, external HTTP calls inside DB transactions, leaked readers/rows)
- [ ] Serverless / autoscaling fleets fronted by a multiplexing proxy (PgBouncer, RDS Proxy) rather than raising per-instance `max`

## API and Runtime Checklist

### Request Handling and Concurrency
- [ ] No synchronous CPU-heavy or blocking I/O work on event-loop threads (Node.js) or async thread-pool threads (C# `.Result`/`.Wait()`, Java blocking calls on reactive Netty threads)
- [ ] Independent downstream calls executed concurrently (`Task.WhenAll`, `CompletableFuture.allOf` / virtual threads, `errgroup`, `Promise.all`) with bounded concurrency
- [ ] Every outbound HTTP, gRPC, and DB call has an explicit timeout and context cancellation propagation
- [ ] Bulk endpoints and batch DB writes used instead of loops of individual round trips
- [ ] Large exports and uploads streamed rather than buffered fully in memory
- [ ] Outbound HTTP clients reuse persistent TCP/TLS connections (single shared `HttpClient` / `http.Transport` / `undici` pool — never instantiate per request)

### Serialization and Payloads
- [ ] Response compression enabled (`gzip` / `zstd` / `br`) for compressible payloads above ~1 KB
- [ ] Payload sizes bounded; request body size limits enforced at gateway and application layers
- [ ] Efficient serialization on hot internal paths (streaming JSON, Protobuf/gRPC where justified by profiling)

### Memory and Garbage Collection
- [ ] In-memory caches have explicit max entry/byte limits and eviction policies
- [ ] No unbounded in-memory queues or buffers (apply backpressure or offload to a durable queue)
- [ ] Allocation hotspots identified via heap/alloc profiles before hand-optimizing object pooling

## Infrastructure Checklist

- [ ] Read replicas or partitioning used only when primary query/index tuning is exhausted
- [ ] Liveness and readiness probes separate (readiness checks critical dependencies; liveness checks process health without cascading restarts)
- [ ] Graceful shutdown drains in-flight requests and closes DB/broker pools cleanly on `SIGTERM`
- [ ] Horizontal autoscaling triggers aligned with saturation signals (CPU, queue depth, request concurrency)

## Caching Strategies

The decision material (which layer, which invalidation strategy, what never to cache) lives in the `performance-optimization` skill. This section covers the read/write patterns and the checklist.

### Read and Write Patterns

| Pattern | How it works | Use when | Watch out for |
|---|---|---|---|
| **Cache-aside** (lazy) | App checks cache, on miss reads origin and populates | Default choice; read-heavy, tolerant of a cold first hit | Every miss hits the origin, so it needs stampede protection |
| **Read-through** | Cache layer itself loads on miss | You want the load path in one place, not at every call site | Hides origin latency; a slow origin looks like a slow cache |
| **Write-through** | Write goes to cache and origin together, synchronously | Reads must never see a stale value after a write | Adds cache latency to every write |
| **Write-behind** (write-back) | Write hits cache, origin updated asynchronously | Write-heavy, and the origin is the bottleneck | Data loss window if the cache dies before the flush. Needs durability you can defend |

### Negative Caching

Cache the *absence* of a result too. A key that misses on every lookup (a nonexistent resource ID probed in a loop) sends every request to the origin, which is a cache that only protects the happy path.

- Store an explicit "not found" sentinel with a **shorter** TTL than positive entries
- Keep the negative TTL short enough that a newly created record appears promptly
- Never let an origin *error* become a negative cache entry, or one failing minute becomes many

### Request Coalescing (Stampede Protection)

One recompute, N waiters. Prevents a hot key's expiry from delivering the full concurrent load to the origin.

**Go (`golang.org/x/sync/singleflight`):**

```go
var sfGroup singleflight.Group

func (s *CatalogService) GetItem(ctx context.Context, key string) (Item, error) {
	if cached, ok := s.cache.Get(key); ok {
		return cached, nil
	}
	v, err, _ := sfGroup.Do(key, func() (any, error) {
		item, err := s.repo.FindItem(ctx, key)
		if err != nil {
			return Item{}, err
		}
		s.cache.Set(key, item, 5*time.Minute)
		return item, nil
	})
	if err != nil {
		return Item{}, err
	}
	return v.(Item), nil
}
```

**TypeScript (in-process promise coalescing):**

```typescript
const inFlight = new Map<string, Promise<unknown>>();

function loadOnce<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fetcher().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}
```

For a shared cache across multiple instances, pair this with a distributed lock or `stale-while-revalidate` so waiters serve the stale value instead of piling onto the database.

### Cache Checklist
- [ ] The cached call was measured as expensive first (caching a fast call adds a hop and buys nothing)
- [ ] Read/write ratio justifies the cache (re-read far more often than written)
- [ ] Cache key includes every input the response varies on: tenant, viewer, locale, permissions, feature flags
- [ ] No per-user data cached under a key that does not identify the user
- [ ] One invalidation strategy chosen (TTL, event/tag, or versioned keys), not an accidental mix
- [ ] Acceptable staleness window written down, not implied by whatever TTL was typed
- [ ] Stampede protection on hot keys (coalescing, lock, or `stale-while-revalidate`)
- [ ] Negative results cached with a shorter TTL; origin errors never cached
- [ ] Eviction policy and memory ceiling set (an unbounded cache is a memory leak)
- [ ] Hit rate monitored — a cache nobody measures is an assumption, and a low hit rate is pure overhead
- [ ] Nothing cached whose staleness is a correctness bug (balances, permissions, inventory at checkout)

## Measurement Commands

### Load Testing

```bash
# k6 (repeatable load test with p95/p99 thresholds and JSON summary)
k6 run --summary-export=load-summary.json loadtests/orders.js

# vegeta (constant-rate HTTP load test, avoids coordinated omission)
echo "GET http://localhost:8080/api/tasks?limit=20" | \
  vegeta attack -rate=200/s -duration=30s | vegeta report -type=json > vegeta-report.json
```

### Runtime Profiling by Stack

```bash
# Go: 30s CPU profile and heap profile via net/http/pprof
go tool pprof -top http://localhost:6060/debug/pprof/profile?seconds=30
go tool pprof -alloc_space -top http://localhost:6060/debug/pprof/heap

# Java (JVM): Java Flight Recorder (JFR) or async-profiler
jcmd <pid> JFR.start name=perf duration=60s filename=recording.jfr
# async-profiler flame graph: asprof -d 30 -f flamegraph.html <pid>

# C# (.NET): live counters and CPU/GC trace
dotnet-counters monitor --process-id <pid> --counters System.Runtime,Microsoft.AspNetCore.Hosting
dotnet-trace collect --process-id <pid> --duration 00:00:30 --output trace.nettrace

# Node.js (TypeScript / JavaScript): V8 CPU and heap profiling
node --cpu-prof --heap-prof dist/server.js
```

### Database Query Analysis

```sql
-- PostgreSQL: capture actual timing, rows, and buffer hits/reads
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title, status
FROM tasks
WHERE tenant_id = $1 AND status = 'pending'
ORDER BY created_at DESC
LIMIT 20;
```

## Common Anti-Patterns

| Anti-Pattern | Impact | Fix |
|---|---|---|
| N+1 queries | Linear DB load growth per item | Use joins, eager loading, or batched `IN`/`ANY` queries |
| Unbounded queries | Memory exhaustion, timeouts | Always paginate with an explicit `LIMIT` and stable order |
| Missing indexes | Full table scans as data grows | Index for filter + sort shape after reading `EXPLAIN ANALYZE` |
| Indexing without reading the plan | Write cost paid, read gain unproven | `EXPLAIN ANALYZE` before and after; revert if plan is unchanged |
| Redundant / unused indexes | Every write pays for them | Audit index usage stats, drop unused indexes |
| Connection pool per request | Exhausts `max_connections` under load | One pool per process; PgBouncer / RDS Proxy for autoscaling |
| External HTTP call inside a DB transaction | Holds DB connections and locks across network latency | Perform external I/O outside transactions; use outbox pattern |
| Per-request `HttpClient` creation | Socket / ephemeral port exhaustion (`TIME_WAIT`) | Reuse a singleton pooled client (`IHttpClientFactory`, shared `http.Transport`, `undici`) |
| Blocking async threads / event loop | Throughput collapse and p99 spikes | Use async I/O end-to-end; offload CPU work to worker pools |
| Cache key missing tenant/viewer | Cross-user data leakage | Include tenant, viewer, locale, and permissions in the key |
| Unbounded in-memory cache | OOM crash under sustained traffic | Enforce max entries/bytes and LRU/TTL eviction |
| Cache stampede on a hot key | Origin takes full concurrent load at expiry | Coalesce misses (`singleflight` / in-flight map) or `stale-while-revalidate` |
