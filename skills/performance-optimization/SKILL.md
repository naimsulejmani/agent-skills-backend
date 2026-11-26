---
name: performance-optimization
description: Optimizes backend service, API, query, and database performance. Use when performance requirements or latency SLOs exist, when you suspect latency or throughput regressions, when p95/p99 response times need improvement, when N+1 query patterns or connection pool exhaustion need fixing, or when CPU, memory, or database profiling reveals bottlenecks.
---

# Performance Optimization

## Overview

Measure before optimizing. Performance work without measurement is guessing — and guessing leads to premature optimization that adds complexity without improving what matters. Profile first, identify the actual bottleneck, fix it, measure again. Optimize only what measurements prove matters.

## When to Use

- Latency or throughput SLOs exist in the spec (p95/p99 budgets, requests per second, batch job windows)
- Monitoring or alerts report slow endpoints, growing queues, or pool exhaustion
- You suspect a code or schema change introduced a performance regression
- Building endpoints or workers that process large datasets or high concurrency
- CPU, memory, GC pauses, or database load are spiking under traffic

**When NOT to use:** Don't optimize before you have evidence of a problem. Premature optimization adds complexity that costs more than the performance it gains.

## Backend Performance Targets

Default baselines when the spec does not define stricter SLOs:

| Metric | Good | Needs Improvement | Poor |
|--------|------|-------------------|------|
| **Read endpoint p95** | ≤ 100ms | ≤ 300ms | > 300ms |
| **Write endpoint p95** | ≤ 200ms | ≤ 500ms | > 500ms |
| **Database query p95** | ≤ 20ms | ≤ 100ms | > 100ms |
| **Pool wait p95** | ≤ 5ms | ≤ 25ms | > 25ms |
| **Error rate under load** | < 0.1% | < 1.0% | ≥ 1.0% |

## The Optimization Workflow

```
1. MEASURE  → Establish baseline with real data
2. IDENTIFY → Find the actual bottleneck (not assumed)
3. FIX      → Address the specific bottleneck
4. VERIFY   → Measure again; keep or revert
5. GUARD    → Add monitoring or load tests to prevent regression
```

### Step 1: Measure

Use two complementary approaches:

- **Synthetic benchmarks (k6, vegeta, wrk, JMH, BenchmarkDotNet, `go test -bench`):** Controlled conditions, reproducible. Best for CI regression detection and before/after comparisons.
- **Production telemetry (APM, OpenTelemetry traces, Prometheus histograms, `pg_stat_statements`):** Real traffic and real data distributions. Required to validate that a fix actually improved production latency.

```go
// Go: benchmark hot path with allocation tracking
// Run: go test -bench=BenchmarkListTasks -benchmem -count=5 ./...
func BenchmarkListTasks(b *testing.B) {
	for b.Loop() {
		if _, err := svc.ListTasks(ctx, tenantID, 20); err != nil {
			b.Fatal(err)
		}
	}
}
```

```bash
# HTTP load baseline with k6 (capture p50/p95/p99 and RPS before editing)
k6 run --summary-export=baseline.json loadtests/tasks-api.js
```

### Where to Start Measuring

Use the symptom to decide what to profile first:

```
What is slow?
├── Single endpoint slow
│   ├── High DB span time? ──→ Run EXPLAIN (ANALYZE, BUFFERS), count queries (N+1?)
│   ├── High downstream HTTP/gRPC time? ──→ Check sequential calls, timeouts, retries
│   └── High handler CPU time? ──→ Capture CPU flame graph (pprof / JFR / dotnet-trace / V8)
├── All endpoints slow at once
│   ├── Time spent waiting for DB? ──→ Check connection pool saturation & idle-in-transaction
│   ├── High CPU / GC pauses? ──→ Check allocation rate, regex backtracking, sync blocking
│   └── Rising memory / OOM? ──→ Capture heap profile, inspect unbounded caches/buffers
└── Intermittent latency spikes (high p99, normal p50)
    ├── Periodic pauses? ──→ Check GC pauses, checkpoint/autovacuum, cron bursts
    ├── Lock waits? ──→ Inspect pg_locks / row contention / mutex contention
    └── Cold misses? ──→ Check cache stampedes and connection warmup
```

### Step 2: Identify the Bottleneck

| Symptom | Likely Cause | Investigation |
|---------|-------------|---------------|
| Slow API responses | N+1 queries, missing indexes, unoptimized joins | Check SQL query log and `EXPLAIN (ANALYZE, BUFFERS)` |
| Every endpoint stalls | Connection pool exhaustion, lock contention | Inspect pool wait metrics and active DB sessions |
| Memory growth / OOM | Unbounded caches, buffered large payloads, leaked handles | Heap snapshot / allocation profile (`pprof`, `dotnet-gcdump`, JFR, V8 heap) |
| CPU spikes | Synchronous heavy work, serialization overhead, regex backtracking | CPU flame graph under representative load |
| High p99 / low p50 | Cache stampedes, sequential downstream calls, GC stop-the-world | Distributed traces on slow percentile requests |

### Step 3: Fix the Bottleneck

Fix the one thing Step 2 identified, nothing else. Each anti-pattern below links to a worked implementation in [references/optimization-patterns.md](references/optimization-patterns.md). Open the section you need when you reach that code, not before.

- **N+1 queries.** One query per row is the most common backend bottleneck. Fetch related rows in one query (join, eager load, or batched `IN`/`ANY` lookup) instead of querying in a loop. [Pattern](references/optimization-patterns.md#n1-queries).
- **Unbounded data fetching.** Every list endpoint paginates with a hard `LIMIT` and a stable sort order; prefer keyset pagination over deep `OFFSET` on large tables. [Pattern](references/optimization-patterns.md#unbounded-data-fetching).
- **Queries that ignore their index.** "Add an index" is the guess; `EXPLAIN (ANALYZE, BUFFERS)` is the measurement. A `Seq Scan` where you expected an index, a `rows=` estimate off by an order of magnitude (run `ANALYZE`), and a `Sort` node above the scan each call for a different fix. Index for the shape of the query (equality columns first, then range/sort). Re-run the plan afterwards; an index that did not change it is a revert. [Pattern](references/optimization-patterns.md#queries-that-ignore-their-index).
- **Connection pool exhaustion.** Signature: *every* endpoint slows at once, time is spent waiting for a connection rather than executing, and the database shows mostly idle sessions. Keep one pool per process sized so `instances × max` stays under `max_connections`, never hold a DB transaction open across an external HTTP call, and multiplex autoscaling/serverless fleets through PgBouncer or RDS Proxy. [Pattern](references/optimization-patterns.md#connection-pool-exhaustion).
- **Sequential I/O and blocking concurrency.** Awaiting independent downstream calls one by one multiplies tail latency; blocking event-loop or async worker threads collapses throughput. Fan out independent calls with bounded concurrency and propagate cancellation contexts. [Pattern](references/optimization-patterns.md#sequential-io-and-blocking-concurrency).
- **Missing caching.** Cache what is expensive to produce and read far more often than it changes; caching an already-fast query adds a network hop and a staleness bug for nothing. Pick the layer deliberately (in-process vs. Redis), include every varying input in the key (tenant, viewer, locale, permissions), choose one invalidation strategy (TTL, event/tag, versioned keys), and protect hot keys from stampedes via request coalescing (`singleflight` / in-flight promises) or `stale-while-revalidate`. Never cache balances, permissions, or checkout inventory. [Pattern](references/optimization-patterns.md#missing-caching); read/write strategies and negative caching in `references/shared/performance-checklist.md`.

### Step 4: Verify (Keep or Revert)

A fix is a hypothesis until you re-measure. This step decides whether it survives.

**Re-measure the way you measured the baseline:** same load script, same dataset size, same warm/cold cache state, same concurrency. Comparing a cold baseline against a warm post-fix run measures the cache, not your change.

**Change one thing at a time.** Three optimizations landed together produce one number, and you cannot attribute it. Measure each in isolation first.

**Beat the noise, not just the mean.** Repeat the run (e.g. `benchstat` over 5+ runs, or multiple k6 windows) and compare the delta against run-to-run variance. A 3% gain inside ±5% variance is noise.

| Result vs. baseline | Action |
|---|---|
| Past the threshold, tests green | **Keep.** Commit with before/after numbers in the message. |
| Within noise (no measurable change) | **Revert.** |
| Worse | **Revert.** |
| Improved, but a test went red | **Revert.** A regression wearing a win's clothing. |

**"Neutral" is a revert, not a keep.** Code you keep, you maintain forever. Make it pay for itself.

**Correctness gates the metric.** An "optimization" that skips validation, drops a transaction lock, or caches data that must be fresh is a bug, not a win.

#### Log every attempt, including the reverted ones

Reverted work leaves no trace in git history, so the same dead idea gets tried again next quarter. Keep a short ledger in the PR description or `PERF.md`:

| Idea | Baseline → Result | Verdict | Why |
|---|---|---|---|
| Switch JSON serializer on `/tasks` | p95 185ms → 182ms | reverted | Inside noise (±8ms). Serialization was 2% of trace time. |
| Add composite index `(tenant_id, created_at DESC)` | p95 185ms → 24ms | kept | Eliminated `Sort` + `Seq Scan` in `EXPLAIN ANALYZE`. |
| Raise DB pool max from 10 to 50 | p95 420ms → 510ms | reverted | Increased DB lock contention; root cause was HTTP call inside transaction. |

### Step 5: Guard Against Regression

Guard the metric consumers actually feel (p95/p99 latency, throughput, error rate, DB query count), not vanity counters:

- **Synthetic CI gate:** Run focused load or micro-benchmarks with thresholds (`k6` thresholds, `go test -bench`, BenchmarkDotNet, or query-count assertions on hot endpoints).
- **Production monitoring:** Alert on sustained p99/p95 SLO burn or pool saturation (see `observability-and-instrumentation`).

```bash
# Enforce p95 latency and error-rate budgets in CI with k6
k6 run --threshold 'http_req_duration{p(95)}<150' \
       --threshold 'http_req_failed<0.005' \
       loadtests/tasks-api.js
```

When either guard fires, return to Step 1 and establish a fresh baseline before proposing another fix.

## See Also

For detailed backend performance checklists, profiling commands across Go/Java/C#/Node, and caching patterns, see `references/shared/performance-checklist.md`.

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "We'll optimize later" | Performance debt compounds. Fix obvious anti-patterns (N+1, unbounded queries) now, defer micro-optimizations. |
| "It's fast on my machine" | Your laptop has 10 rows and 1 user. Measure with production-scale data and concurrency. |
| "This optimization is obvious" | If you didn't profile, you don't know. Measure first. |
| "Users won't notice 100ms" | Downstream latencies compound across microservices. A 100ms stall per hop turns into seconds at the edge. |
| "The ORM handles performance" | ORMs hide N+1 queries, over-fetching, and missing indexes unless you inspect the generated SQL and plans. |
| "The query is slow, add an index" | Read `EXPLAIN ANALYZE` first. The index may already exist and be unusable, and every index taxes writes forever. |
| "Just cache it" | Caching an already-cheap call buys nothing and adds a staleness bug. Cache what is expensive *and* re-read far more than written. |
| "Raise the pool size, we're running out of connections" | A pool bigger than the database can serve moves the queue somewhere less visible. Find what holds connections. |
| "It didn't help much, but it doesn't hurt" | Neutral changes are a revert. You pay maintenance on them forever and got nothing back. |
| "We already wrote it, may as well keep it" | Sunk cost. The benchmark doesn't care how long the change took to write. |

## Red Flags

- Optimization without profiling or benchmark data to justify it
- N+1 query patterns in repositories, ORM lazy loading, or resolvers
- An index added without `EXPLAIN ANALYZE` before and after to justify it
- External HTTP/gRPC calls executed inside an open database transaction
- A cache key that omits an input the response depends on (tenant, viewer, locale, permissions)
- A cache with no stated staleness window, eviction limit, or invalidation strategy
- Connection pool size raised in response to exhaustion without finding what holds connections
- List endpoints without pagination or hard `LIMIT` caps
- Per-request HTTP or DB client instantiation instead of shared connection pools
- Optimizations kept without a re-measurement that beats run-to-run variance
- Several optimizations bundled into one measurement so no single change can be attributed
- A "win" that required a test to be changed, skipped, or deleted

## Verification

After any performance-related change:

- [ ] Before and after measurements exist with specific numbers (p50/p95/p99, RPS, query time, or allocs/op)
- [ ] The result was re-measured under identical conditions (dataset, warm/cold state, concurrency)
- [ ] The improvement exceeds run-to-run variance, not just a single noisy sample
- [ ] Changes that didn't beat the baseline were reverted, not kept as neutral
- [ ] Attempts (kept and reverted alike) are logged so dead ideas aren't re-run
- [ ] The specific bottleneck is identified and addressed
- [ ] No N+1 queries or unbounded fetches in new data access code
- [ ] Any new index is justified by `EXPLAIN ANALYZE` before and after, with write cost considered
- [ ] Any new cache states its key dimensions, staleness window, memory limit, and invalidation strategy
- [ ] A regression guard (benchmark threshold, query-count test, or SLO alert) protects the primary metric
- [ ] Existing tests still pass (optimization didn't alter behavior)
