# Backend Optimization Patterns

Worked fixes for the anti-patterns named in Step 3 of the `performance-optimization` skill. Open the section you need after Step 2 has identified the bottleneck — it is not meant to be read top to bottom.

Checklists, profiling commands, latency diagnosis, and caching read/write strategies live in `../references/shared/performance-checklist.md`.

## N+1 Queries

### C# (EF Core)

```csharp
// BAD: N+1 — one query per task to load the owner (lazy loading / loop query)
var tasks = await db.Tasks.Where(t => t.TenantId == tenantId).ToListAsync(ct);
foreach (var task in tasks)
{
    task.Owner = await db.Users.FindAsync([task.OwnerId], ct);
}

// GOOD: Single query with projection + AsNoTracking for read paths
var tasks = await db.Tasks
    .AsNoTracking()
    .Where(t => t.TenantId == tenantId)
    .OrderByDescending(t => t.CreatedAt)
    .Take(20)
    .Select(t => new TaskSummaryDto(t.Id, t.Title, t.Owner.DisplayName))
    .ToListAsync(ct);
```

### Java (Spring Data JPA)

```java
// GOOD: Fetch join avoids N+1 without enabling global EAGER fetching
@Query("""
    SELECT t FROM Task t
    JOIN FETCH t.owner
    WHERE t.tenantId = :tenantId
    ORDER BY t.createdAt DESC
    """)
List<Task> findRecentWithOwner(@Param("tenantId") UUID tenantId, Pageable pageable);
```

## Unbounded Data Fetching

Always enforce a maximum page size at the API boundary. Prefer keyset (cursor) pagination over large `OFFSET` scans on growing tables.

### Java (Spring Data / SQL Keyset Pagination)

```java
// BAD: Unbounded fetch loads entire table into heap
List<Task> all = taskRepository.findByTenantId(tenantId);

// GOOD: Bounded keyset pagination — constant index seek regardless of page depth
int safeLimit = Math.min(Math.max(requestedLimit, 1), 100);
List<Task> page = taskRepository.findAfterCursor(
    tenantId, cursorCreatedAt, cursorId, PageRequest.ofSize(safeLimit)
);
```

```sql
-- Keyset query paired with composite index (tenant_id, created_at DESC, id DESC)
SELECT id, title, created_at
FROM tasks
WHERE tenant_id = $1
  AND (created_at, id) < ($2, $3)
ORDER BY created_at DESC, id DESC
LIMIT $4;
```

## Queries That Ignore Their Index

"Add an index" is the guess. The query plan is the measurement:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title FROM tasks
WHERE tenant_id = $1 AND status = 'pending'
ORDER BY created_at DESC
LIMIT 20;
```

Three things in the output decide the fix:

| What you see | What it means |
|---|---|
| `Seq Scan` on a large table where you expected an index | No usable index for this predicate |
| Estimated `rows=` off from actual by an order of magnitude | Stale statistics — run `ANALYZE tasks;` before adding indexes |
| A `Sort` node above the scan | The index covers the filter but not the `ORDER BY` |

Index for the **shape of the query**, not a single column in isolation. Equality columns come first, then the range or sort column:

```sql
CREATE INDEX CONCURRENTLY idx_tasks_tenant_status_created
  ON tasks (tenant_id, status, created_at DESC);
```

**When an index will not help:**

| Situation | Why |
|---|---|
| Low selectivity, querying the dominant value (95% of rows are `completed`) | Sequential scan is cheaper. For the rare 5% value, use a partial index (`WHERE status = 'failed'`) |
| Leading wildcard (`LIKE '%term'`) | B-tree cannot seek without a prefix; use trigram (`pg_trgm`) or full-text (`tsvector`) |
| Function on the column (`WHERE lower(email) = $1`) | Plain column index is bypassed; create an expression index `ON users (lower(email))` |
| Write-heavy table | Every index taxes every `INSERT`/`UPDATE`; measure write throughput too |

Re-run `EXPLAIN (ANALYZE, BUFFERS)` after. An index that did not change the plan is a revert (Step 4).

## Connection Pool Exhaustion

The signature is distinctive: **every** endpoint slows at once, time is spent waiting for a connection rather than executing SQL, and the database shows mostly idle sessions.

### Go (`pgxpool`)

```go
// GOOD: One shared pool per process, sized so instances × MaxConns < DB max_connections
cfg, err := pgxpool.ParseConfig(databaseURL)
if err != nil {
	return nil, err
}
cfg.MaxConns = 10
cfg.MinConns = 2
cfg.MaxConnIdleTime = 30 * time.Second
cfg.MaxConnLifetime = 30 * time.Minute
// Always bound acquire wait via request context deadline:
// ctx, cancel := context.WithTimeout(req.Context(), 5*time.Second)
pool, err := pgxpool.NewWithConfig(ctx, cfg)
```

### Java (HikariCP)

```yaml
spring:
  datasource:
    hikari:
      maximum-pool-size: 10        # instances × max must stay under DB max_connections
      connection-timeout: 5000     # fail fast (ms) instead of queueing requests forever
      idle-timeout: 300000
      leak-detection-threshold: 10000
```

**Bigger is not faster.** A pool larger than what the database can execute concurrently moves the queue from your service to the database where it degrades every tenant. Never perform external HTTP calls while holding a database transaction open. When instance counts scale dynamically (Kubernetes HPA, serverless), multiplex through PgBouncer or RDS Proxy rather than raising `max`.

## Sequential I/O and Blocking Concurrency

Independent downstream calls executed serially sum their tail latencies; unbounded fan-out overwhelms dependencies. Run independent calls concurrently with explicit bounds and cancellation.

### Go (`errgroup` with bounded concurrency)

```go
g, gctx := errgroup.WithContext(ctx)
g.SetLimit(8) // Cap concurrent downstream calls

var profile UserProfile
var permissions []string

g.Go(func() error {
	var err error
	profile, err = userClient.GetProfile(gctx, userID)
	return err
})
g.Go(func() error {
	var err error
	permissions, err = authClient.GetPermissions(gctx, userID)
	return err
})
if err := g.Wait(); err != nil {
	return Summary{}, err
}
```

### Node.js / JavaScript (streaming instead of buffering large exports)

```javascript
// BAD: Buffers 100k rows into memory before writing byte 1
const rows = await db.query('SELECT id, email, total FROM invoices');
res.json(rows);

// GOOD: Stream NDJSON directly to the response with backpressure
res.setHeader('Content-Type', 'application/x-ndjson');
for await (const row of db.stream('SELECT id, email, total FROM invoices')) {
  if (!res.write(`${JSON.stringify(row)}\n`)) {
    await once(res, 'drain');
  }
}
res.end();
```

## Missing Caching

Cache what is expensive to produce and read far more often than it changes. Caching an already-fast query adds a network hop, a staleness window, and an eviction policy for no gain.

**Pick the layer deliberately:**

| Layer | Visible to | Use when | Cost |
|---|---|---|---|
| In-process (LRU / `IMemoryCache` / Caffeine) | One instance | Small, hot, per-instance staleness is acceptable | Each instance drifts independently; invalidation reaches only one |
| Shared (Redis, Valkey, Memcached) | All instances | Instances must agree, or recompute is expensive | Network hop + another service to run and monitor |
| HTTP / Gateway cache | Shared per URL + `Vary` | Public or cache-keyed read endpoints | Invalidation is hard; verify `Cache-Control` and `Vary` carefully |

### TypeScript (Redis cache-aside with explicit key dimensions and TTL)

```typescript
// Key includes every input the output depends on (tenant + locale + version)
function buildCatalogKey(tenantId: string, locale: string): string {
  return `catalog:v2:${tenantId}:${locale}`;
}

async function getCatalog(tenantId: string, locale: string): Promise<Catalog> {
  const key = buildCatalogKey(tenantId, locale);
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as Catalog;

  const catalog = await db.catalog.findForTenant(tenantId, locale);
  await redis.set(key, JSON.stringify(catalog), 'EX', 300); // 5-minute staleness window
  return catalog;
}
```

**Key design decides correctness.** Include every input that alters the response (tenant, viewer, locale, permissions, feature flags). Omitting tenant or viewer leaks one user's data to another.

**Choose one invalidation strategy:**

| Strategy | Trade-off |
|---|---|
| TTL | Simplest; write down the acceptable staleness window explicitly |
| Event or tag based | Fresh on write, but writers must know cache keys/tags |
| Versioned keys (`tenant:42:catalog:v7`) | Avoids active deletion; old keys expire naturally |

**Guard against stampedes.** Coalesce concurrent misses (`singleflight` in Go, in-flight promise map in Node/C#/Java) or serve `stale-while-revalidate` so one worker recomputes while callers do not hammer the database.

**Do not cache:** balances, permissions, or checkout inventory where staleness causes correctness bugs. See `../references/shared/performance-checklist.md#caching-strategies` for request coalescing, write strategies, negative caching, and the cache checklist.
