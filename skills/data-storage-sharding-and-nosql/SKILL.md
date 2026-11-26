---
name: data-storage-sharding-and-nosql
description: Selects and scales backend storage engines across relational databases (PostgreSQL, MySQL, SQL Server), NoSQL stores (MongoDB, DynamoDB, Cassandra), time-series databases (TimescaleDB, InfluxDB, ClickHouse), search indexes (Elasticsearch), read replicas, partitioning, and horizontal sharding. Use when choosing SQL vs NoSQL vs time-series or search databases for a workload, handling read-replica lag and isolation levels, designing table partitioning or horizontal sharding and shard keys, configuring CAP/PACELC quorum reads and writes, or architecting high-ingest time-series rollups and retention.
---

# Data Storage Selection, Partitioning, Sharding, NoSQL & Time-Series

## Overview

Your database choice and partitioning model are the hardest backend decisions to reverse once terabytes of data accumulate. Pick the storage engine from actual query and write patterns (not hype), scale relational databases cleanly through indexing, read replicas, and declarative partitioning before taking on sharding's operational tax, choose shard keys that avoid hotspots, and apply purpose-built NoSQL or time-series patterns where write volume, schema shape, or retention math demand them.

## When to Use

- Choosing the right database type: Relational (PostgreSQL/SQL Server/MySQL), Key-Value (DynamoDB), Document (MongoDB), Wide-Column (Cassandra/ScyllaDB), Time-Series (TimescaleDB/InfluxDB/ClickHouse), Search (OpenSearch/Elasticsearch), Graph (Neo4j), or Object Storage (S3/GCS)
- Scaling read-heavy relational workloads with Read Replicas and handling replication lag
- Designing vertical partitioning, horizontal table partitioning, or full horizontal sharding and shard keys
- Reasoning about ACID isolation levels, CAP / PACELC trade-offs, and quorum math (`W + R > N`)
- Designing high-ingest **Time-Series** storage (metrics, IoT telemetry, audit events, financial ticks) with compression, downsampling rollups, and retention

**When NOT to use:**
- For code-first ORM entity mapping and versioned DDL migrations (EF Core, JPA/Flyway, Prisma, Drizzle), use `database-and-code-first-migrations`.
- For Redis caching topologies, data structures, and cache-miss defenses, use `redis-and-distributed-caching`.
- For tuning a specific slow SQL query with `EXPLAIN ANALYZE`, use `performance-optimization`.

## Process

### Step 1: Choose the Storage Engine by Access Pattern

Default to a **relational database (PostgreSQL)** unless a concrete workload property proves a specialized store is better:

| Storage Class | Examples | Choose When | Avoid When |
|---|---|---|---|
| **Relational (RDBMS)** | PostgreSQL, SQL Server, MySQL | ACID transactions, relational joins, strict integrity, financial ledgers, default general-purpose store | Ultra-high multi-region write ingest exceeding single-primary capacity without sharding |
| **Key-Value** | DynamoDB, Redis (volatile), RocksDB | Predictable primary-key lookups at massive scale with single-digit ms latency | Ad-hoc multi-attribute filtering or complex relational joins |
| **Document** | MongoDB, Cosmos DB | Semi-structured / polymorphic aggregates fetched and updated as one cohesive document (catalogs, CMS) | Heavy cross-collection normalized joins or multi-entity financial integrity |
| **Wide-Column (LSM)** | Cassandra, ScyllaDB, Bigtable | Massive append-heavy distributed writes (`100K+ writes/sec`), multi-DC active-active availability, known partition-key queries | Ad-hoc `WHERE` queries, frequent updates/deletes creating tombstones, strict ACID transactions |
| **Time-Series** | TimescaleDB, InfluxDB, Prometheus, ClickHouse | High-ingest timestamped metrics, IoT sensors, logs, ticks needing time-range rollups, compression, and TTL drop | OLTP single-row CRUD transactions |
| **Full-Text Search** | OpenSearch, Elasticsearch | Fuzzy search, relevance ranking, autocomplete, faceted filters (always treated as a **secondary index** synced from primary via outbox/CDC) | Primary source of truth |
| **Object Storage** | AWS S3, GCS, Azure Blob | Immutable blobs, media, exports, backups (backed by erasure coding for 11 nines durability) | Low-latency random byte mutation |

### Step 2: Scale Reads First (Indexes → Read Replicas → Lag Handling)

Before partitioning or sharding, exhaust vertical scaling, proper composite indexes, and **Read Replicas** (which scale read-heavy 90/10 workloads horizontally):

- **Replication lag is real:** Asynchronous replicas lag milliseconds to seconds behind the primary.
- **Read-your-own-writes consistency:** Route reads to the primary for the user's own recently mutated resources (e.g., short-lived session cookie / Redis marker `wrote_at` for 5s, or compare replica LSN against write LSN before serving).
- **Choose isolation level deliberately:**
  - `Read Committed` (PostgreSQL default): fast, avoids dirty reads, allows non-repeatable reads — pair with optimistic versioning (`WHERE id = $1 AND version = $2`) or `SELECT ... FOR UPDATE` on money/inventory mutations.
  - `Repeatable Read` / `Serializable`: required for complex multi-row financial invariants; handle serialization retry (`SQLSTATE 40001`).

### Step 3: Partition Before Sharding

1. **Vertical Partitioning:** Split wide/cold columns (`payload_blob`, `audit_raw_json`, `profile_bio`) into a separate table or Object Storage so hot index pages stay compact in RAM.
2. **Horizontal Table Partitioning (single DB instance):** Partition massive append-only tables (`events`, `audit_logs`, `orders`) by time range (`PARTITION BY RANGE (created_at)`) or `tenant_id` hash. Range partitioning makes retention instant (`DROP TABLE events_2025_01` instead of locking `DELETE` + vacuum bloat) and enables partition pruning.

### Step 4: Horizontal Sharding (Only When Single Primary Hits Write/Storage Ceiling)

Sharding splits data across multiple independent database primaries. Never shard prematurely — once sharded, cross-shard joins and multi-shard ACID transactions disappear.

**Shard key selection rules:**
- **High cardinality & uniform distribution:** Never shard on boolean flags, low-cardinality status, or monotonically increasing timestamps (all new writes hammer the newest shard!).
- **Aligned with primary queries:** If 95% of queries filter by `tenant_id` or `user_id`, shard by `tenant_id` so single-tenant queries hit exactly **one shard** (no scatter-gather).
- **Celebrity / hotspot mitigation:** When one massive enterprise tenant or celebrity accounts for 20% of traffic, isolate them on dedicated shards (lookup directory) or salt the shard key (`tenantId#0..N`) for write spreading and fan-in reads.

**Routing strategies:**
- **Hash / Consistent Hashing (virtual nodes):** Even write distribution; consistent hashing minimizes key movement when adding shards. Prefer **logical shards** (e.g., 1,024 virtual buckets mapped to 8 physical DBs) so resharding moves buckets cleanly without rehashing every row.
- **Range-based:** Easy range scans, vulnerable to hot tail shards.
- **Directory / Lookup service:** Maximum flexibility for tenant isolation and dedicated enterprise shards; cache lookup aggressively in L1/Redis.

**Handling sharding trade-offs:**
- Cross-shard joins → denormalize needed display fields or project into a dedicated read model via events/outbox.
- Cross-shard writes → Saga + Transactional Outbox (`microservices-and-event-driven`, `background-jobs-and-workers`), never 2PC.

### Step 5: NoSQL Consistency (CAP/PACELC) & Time-Series Architecture

#### Distributed NoSQL Quorum Math
For replicated NoSQL systems (Cassandra, ScyllaDB, Dynamo-style stores) with replication factor `N` (typically `3`):
- **Strong consistency:** `W + R > N` (e.g., `N=3, W=2, R=2` — `LOCAL_QUORUM`) guarantees every read overlaps the latest acknowledged write.
- **Eventual consistency / low latency:** `W=1, R=1` prioritizes availability/latency under partitions (PACELC `PA/EL`); requires idempotent merges or CRDTs / LWW resolution.
- **Model queries first:** In DynamoDB / Cassandra, design partition key (`PK`) + sort key (`SK`) around every query pattern upfront — avoid full-table scans (`Scan` / `ALLOW FILTERING`).

#### Time-Series Storage (Metrics, Telemetry, IoT, Financial Ticks)
Relational B-trees choke on millions of timestamped inserts/sec and `DELETE` retention sweeps. Design time-series storage around four primitives:
1. **Time-chunked hypertables / LSM blocks:** Writes hit only the hot in-memory chunk; older chunks become immutable and compress 10×–20× (Gorilla float / delta-of-delta timestamp compression).
2. **Downsampling & Continuous Rollups:** Keep raw `1s`/`10s` granularity for 7–14 days, `1m` rollups for 90 days, and `1h` aggregates for 1–5 years.
3. **Automated chunk-drop retention:** Drop expired time partitions atomically (`add_retention_policy` / TTL) — zero `DELETE` vacuum overhead.
4. **Strict tag cardinality bounds:** Never put `user_id`, `request_id`, or raw URLs in metric tags/labels.

Worked implementations across SQL (PostgreSQL declarative partitioning + TimescaleDB hypertable & continuous aggregate rollup), Java (Read-Your-Own-Writes replica router), Go (Consistent-Hash shard router), TypeScript (DynamoDB partition+sort key modeling), and C# (batched time-series ingestion) live in [references/storage-and-sharding-patterns.md](references/storage-and-sharding-patterns.md).

## See Also

- Worked partitioning, sharding, NoSQL, and time-series code samples (SQL, Java, Go, TypeScript, C#): [references/storage-and-sharding-patterns.md](references/storage-and-sharding-patterns.md)
- Complete system design & storage scaling checklist: `references/shared/system-design-and-scaling-checklist.md`
- Code-first entities and reviewed migrations: `database-and-code-first-migrations`
- Capacity estimation, load balancers & scale-up ladder: `system-design-and-scaling`
- Redis caching & penetration/avalanche/breakdown defenses: `redis-and-distributed-caching`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "We need MongoDB / Cassandra from day one because SQL doesn't scale" | Modern PostgreSQL with proper indexing, read replicas, and partitioning handles millions of users and thousands of QPS with full ACID guarantees. Choose NoSQL for a concrete access/write-pattern reason. |
| "Let's shard by `created_at` so queries are clean" | Time-based sharding directs 100% of current writes to a single hot shard while older shards sit idle. Use time for *local table partitioning*, high-cardinality entity/tenant keys for *sharding*. |
| "Just route all GETs to read replicas" | Users immediately see stale data after saving a form or placing an order due to replication lag. Route writer's own immediate reads to primary or check LSN. |
| "We'll use Elasticsearch as our primary database" | Search indexes lack ACID durability and transactional semantics. Keep an authoritative primary store and sync search asynchronously via outbox/CDC. |
| "Store raw 1-second metrics forever in one unpartitioned Postgres table" | Index bloat and `DELETE` vacuum storms will cripple the primary DB. Use time-partitioned hypertables, compression, downsampling rollups, and chunk-drop retention. |

## Red Flags

- Sharding adopted before exhausting indexing, Redis caching, read replicas, and local partitioning
- Shard key with low cardinality or monotonic timestamp causing single-shard write hotspots
- Scatter-gather queries scanning every shard on hot request paths
- Read replicas serving writes-followed-by-reads with zero replication-lag mitigation
- Full-text search index used as the sole source of truth without a durable primary store
- NoSQL queries relying on `Scan` or `ALLOW FILTERING` in production request paths
- Time-series tables with unbounded retention, zero downsampling, or high-cardinality user/request ID tags

## Verification

Before committing to a storage, partitioning, NoSQL, or time-series architecture:

- [ ] Storage engine choice is justified in an ADR by quantified read/write QPS, consistency, and query shapes
- [ ] Read replica lag handling (read-your-own-writes / LSN pinning) and transaction isolation level are explicit
- [ ] Vertical and declarative horizontal partitioning were evaluated before introducing multi-primary sharding
- [ ] Any shard key guarantees high cardinality, uniform writes, single-shard hot queries, and celebrity/hotspot mitigation
- [ ] Distributed NoSQL configs document `N`, `W`, `R` quorum trade-offs and forbid production table scans
- [ ] Time-series stores enforce chunked partitioning, compression, downsampling rollups, bounded tag cardinality, and automated retention
- [ ] Search / analytics read stores are fed asynchronously from the authoritative store (never treated as primary truth)
