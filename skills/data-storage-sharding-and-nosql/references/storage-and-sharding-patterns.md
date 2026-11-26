# Storage, Partitioning, Sharding, NoSQL & Time-Series Patterns

Worked implementations for `data-storage-sharding-and-nosql` across SQL (PostgreSQL + TimescaleDB), Java, Go, TypeScript, and C#.

Complete storage and scaling checklist lives in `../references/shared/system-design-and-scaling-checklist.md`.

## PostgreSQL Declarative Time Partitioning (Instant Drop Retention)

```sql
-- Partition append-only audit/event tables by month for partition pruning & instant retention drops
CREATE TABLE audit_events (
    id          UUID        NOT NULL,
    tenant_id   UUID        NOT NULL,
    event_type  TEXT        NOT NULL,
    payload     JSONB       NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (created_at, id)
) PARTITION BY RANGE (created_at);

CREATE TABLE audit_events_2026_11 PARTITION OF audit_events
    FOR VALUES FROM ('2026-11-01 00:00:00Z') TO ('2026-12-01 00:00:00Z');

CREATE INDEX idx_audit_2026_11_tenant_time
    ON audit_events_2026_11 (tenant_id, created_at DESC);

-- Instant O(1) retention cleanup — zero DELETE table bloat or vacuum storm:
-- DROP TABLE audit_events_2025_10;
```

## Time-Series Hypertable, Compression, Rollups & Retention (TimescaleDB)

```sql
-- High-ingest sensor / API metrics table
CREATE TABLE service_metrics (
    ts            TIMESTAMPTZ      NOT NULL,
    service_name  TEXT             NOT NULL, -- bounded cardinality
    region        TEXT             NOT NULL, -- bounded cardinality
    latency_ms    DOUBLE PRECISION NOT NULL,
    status_class  SMALLINT         NOT NULL
);

SELECT create_hypertable('service_metrics', 'ts', chunk_time_interval => INTERVAL '1 day');

-- Compress chunks older than 7 days (10x-20x storage reduction)
ALTER TABLE service_metrics SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'service_name, region',
    timescaledb.compress_orderby = 'ts DESC'
);
SELECT add_compression_policy('service_metrics', INTERVAL '7 days');

-- Continuous 1-minute downsampled rollup for fast long-range dashboards
CREATE MATERIALIZED VIEW service_metrics_1m
WITH (timescaledb.continuous) AS
SELECT time_bucket('1 minute', ts) AS bucket,
       service_name,
       region,
       avg(latency_ms) AS avg_ms,
       percentile_agg(latency_ms) AS latency_pct
FROM service_metrics
GROUP BY bucket, service_name, region;

-- Drop raw high-granularity chunks after 14 days while keeping 1m rollups for 1 year
SELECT add_retention_policy('service_metrics', INTERVAL '14 days');
```

## Read-Your-Own-Writes Replica Routing

Prevent users from seeing stale data right after a write by routing that actor's reads to the primary during the replication lag window.

### Java (Spring `AbstractRoutingDataSource` + Redis write-stickiness marker)

```java
public final class ReadWriteRoutingDataSource extends AbstractRoutingDataSource {
    public enum Target { PRIMARY, REPLICA }

    private static final ThreadLocal<Target> CONTEXT = ThreadLocal.withInitial(() -> Target.PRIMARY);

    public static void use(Target target) { CONTEXT.set(target); }
    public static void clear() { CONTEXT.remove(); }

    @Override
    protected Object determineCurrentLookupKey() {
        return CONTEXT.get();
    }
}

// Middleware / interceptor decides PRIMARY vs REPLICA per request:
// 1. Any write (POST/PUT/PATCH/DELETE) -> PRIMARY + set Redis key `ryw:{userId}` with EX 5
// 2. Any read (GET) -> if `ryw:{userId}` exists -> PRIMARY (read-your-own-writes), else -> REPLICA
```

## Logical-Bucket Shard Router (Consistent Resharding Without Row Rehashing)

Map `shardKey -> logicalBucket (0..1023) -> physicalShard` so scaling from 4 to 8 physical databases only migrates half the logical buckets cleanly.

### Go

```go
package sharding

import (
	"hash/fnv"
	"sync/atomic"
)

const LogicalBuckets = 1024

type Router struct {
	// Atomically swappable routing table updated from config/etcd during resharding
	bucketToShard atomic.Pointer[[LogicalBuckets]string]
}

func (r *Router) ShardForTenant(tenantID string) string {
	h := fnv.New32a()
	_, _ = h.Write([]byte(tenantID))
	bucket := h.Sum32() % LogicalBuckets
	table := r.bucketToShard.Load()
	return table[bucket]
}
```

## NoSQL Single-Table Partition Key + Sort Key Design

Design partition keys (`PK`) and sort keys (`SK`) directly from your access patterns so every hot read executes as a single `Query` (never a full-table `Scan`).

### TypeScript (DynamoDB — `PK` + `SK` for multi-tenant orders & `ConsistentRead` option)

```typescript
import { DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';

// Access pattern: "Fetch the 20 most recent orders for a tenant"
// Key schema: PK = "TENANT#<tenantId>", SK = "ORDER#<isoTimestamp>#<orderId>"
export async function listRecentTenantOrders(
  ddb: DynamoDBDocumentClient,
  tenantId: string,
  requireStrongRead: boolean,
) {
  const res = await ddb.send(
    new QueryCommand({
      TableName: 'CommerceTable',
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': `TENANT#${tenantId}`,
        ':prefix': 'ORDER#',
      },
      ScanIndexForward: false, // Newest first via time-ordered SK
      Limit: 20,
      // Strong read (quorum) when read-after-write consistency is required; eventual otherwise
      ConsistentRead: requireStrongRead,
    }),
  );
  return res.Items ?? [];
}
```

## High-Throughput Batched Time-Series Ingestion

Batch telemetry points in bounded memory buffers with a size + flush-interval trigger and backpressure so millions of samples don't saturate DB connections with single-row `INSERT`s.

### C# (.NET — `Channel<T>` bounded buffer + `Npgsql` binary `COPY` batch flush)

```csharp
public sealed class TelemetryIngestor(NpgsqlDataSource dataSource) : BackgroundService
{
    private readonly Channel<MetricSample> _channel = Channel.CreateBounded<MetricSample>(
        new BoundedChannelOptions(50_000) { FullMode = BoundedChannelFullMode.DropOldest });

    public bool TryEnqueue(MetricSample sample) => _channel.Writer.TryWrite(sample);

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var batch = new List<MetricSample>(1_000);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));

        while (!ct.IsCancellationRequested)
        {
            while (batch.Count < 1_000 && _channel.Reader.TryRead(out var item))
                batch.Add(item);

            if (batch.Count > 0)
            {
                await BulkCopyAsync(batch, ct);
                batch.Clear();
            }
            else
            {
                await timer.WaitForNextTickAsync(ct);
            }
        }
    }

    private async Task BulkCopyAsync(List<MetricSample> samples, CancellationToken ct)
    {
        await using var conn = await dataSource.OpenConnectionAsync(ct);
        await using var writer = await conn.BeginBinaryImportAsync(
            "COPY service_metrics (ts, service_name, region, latency_ms, status_class) FROM STDIN (FORMAT BINARY)", ct);
        foreach (var s in samples)
        {
            await writer.StartRowAsync(ct);
            await writer.WriteAsync(s.Timestamp, NpgsqlTypes.NpgsqlDbType.TimestampTz, ct);
            await writer.WriteAsync(s.ServiceName, ct);
            await writer.WriteAsync(s.Region, ct);
            await writer.WriteAsync(s.LatencyMs, ct);
            await writer.WriteAsync(s.StatusClass, ct);
        }
        await writer.CompleteAsync(ct);
    }
}
```
