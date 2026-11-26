---
name: system-design-and-scaling
description: Plans scalable backend system architectures from thousands to millions of users with capacity estimation, load balancers, CDN, rate limiters, consistent hashing, and distributed IDs. Use when designing a new high-scale backend architecture, performing back-of-the-envelope QPS/storage/bandwidth estimation, planning horizontal scaling tiers, configuring L4/L7 load balancers or CDN edge caching, designing a distributed rate limiter or Snowflake ID generator, or auditing single points of failure.
---

# System Design and Scaling Architecture

## Overview

Good system design matches architectural complexity to measured scale — never building a 100M-user distributed topology for 500 users, and never getting blindsided when traffic grows 100×. Quantify load first with back-of-the-envelope estimation, progress deliberately up the scaling ladder, push static and edge work to load balancers and CDNs, protect entry points with atomic rate limiting, and audit every tier for single points of failure.

## When to Use

- Architecting a new backend system or preparing an existing service to scale 10×–1000×
- Performing back-of-the-envelope capacity math (QPS, peak QPS, storage, bandwidth, cache RAM)
- Designing L4/L7 load balancing, stateless horizontal scaling, CDN edge caching, or multi-region/GeoDNS failover
- Designing a distributed rate limiter, distributed unique ID generator (Snowflake / UUIDv7), fan-out feed, or flash-sale traffic absorption pipeline
- Running a pre-implementation architecture review to expose bottlenecks and single points of failure (SPOFs)

**When NOT to use:**
- For Redis internals, data structures, cache penetration/avalanche/breakdown defenses, or Redlock fencing tokens, use `redis-and-distributed-caching`.
- For choosing SQL vs. NoSQL vs. Time-Series databases, read replicas, partitioning, or sharding internals, use `data-storage-sharding-and-nosql`.
- For profiling an existing slow endpoint or SQL query plan, use `performance-optimization`.

## The 4-Step System Design Workflow

```
1. ESTIMATE  → Quantify QPS, peak QPS, storage, bandwidth, cache RAM, and SLA nines
2. SCALE     → Pick the simplest tier on the scaling ladder that covers 12–24 months
3. DEEP DIVE → Design LB/CDN, stateless tier, rate limits, IDs, and hot-path traffic patterns
4. AUDIT     → Eliminate SPOFs, bound failure domains, and document next scaling trigger
```

### Step 1: Back-of-the-Envelope Capacity Estimation

Estimate orders of magnitude before picking infrastructure. Use round numbers (`1 day ≈ 10^5 sec` — exact `86,400`):

```
Average QPS    = (DAU × actions_per_user_per_day) / 86,400
Peak QPS       = Average QPS × 2 to 5  (or 10×–50× for flash sales / viral spikes)
5-Year Storage = Daily_Write_Bytes × 365 × 5 × Replication_Factor (typically 3×)
Cache Memory   = Daily_Read_Working_Set × 0.20  (80/20 rule: 20% of keys serve 80% of reads)
Bandwidth      = Peak_QPS × Average_Payload_Bytes
```

**Reference latency & SLA budgets:**

| Operation | Typical Latency | Availability SLA | Max Downtime / Year |
|---|---|---|---|
| L1 / RAM access | ~1 ns – 100 ns | 99% (2 nines) | 3.65 days |
| Redis / local network RTT | ~0.5 ms – 1 ms | 99.9% (3 nines) | 8.77 hours |
| SSD random read / DB index seek | ~0.1 ms – 5 ms | 99.95% | 4.38 hours |
| Same-region DB query + network | ~2 ms – 15 ms | 99.99% (4 nines) | 52.6 minutes |
| Cross-continent round trip | ~100 ms – 150 ms | 99.999% (5 nines) | 5.26 minutes |

### Step 2: Follow the Scale-Up Ladder (Only Pay for What You Need)

Never jump straight to Tier 4. Build cleanly at your current tier while documenting the exact metric threshold that triggers the next tier:

| Tier | Approximate Scale | Core Architecture Additions | Trigger to Advance |
|---|---|---|---|
| **Tier 1** | 0 – 10K DAU (< 50 QPS) | Modular stateless service + managed primary DB + automated backups + structured observability | Single node CPU/memory > 70% or availability needs > 1 node |
| **Tier 2** | 10K – 100K DAU (50 – 500 QPS) | L7 Load Balancer + multi-instance stateless app tier + Redis cache + CDN + Object Storage + DB read replicas | Write QPS saturates primary DB or slow sync work blocks requests |
| **Tier 3** | 100K – 1M DAU (500 – 5K QPS) | Async queues/workers (`background-jobs-and-workers`) + Distributed rate limiter + Declarative DB partitioning + Multi-AZ failover | Single primary DB storage/write IOPS or regional latency hits ceiling |
| **Tier 4** | 1M – 100M+ DAU (5K+ QPS) | Horizontal sharding + Consistent hashing + Multi-region/GeoDNS + Specialized stores (Time-Series, Search, NoSQL) | Global traffic, regulatory residency, or 99.99%+ SLA |

### Step 3: Core Scale Building Blocks

#### Load Balancers (L4 vs. L7) and Stateless Tiers
- **Stateless app servers are non-negotiable** for horizontal autoscaling: keep user sessions in Redis or signed tokens, files in Object Storage (S3/GCS/Blob), and background state in durable queues.
- **L4 Load Balancer (TCP/UDP — NLB, IPVS):** Ultra-high packet throughput, lowest latency, preserves TCP streams (gRPC/WebSockets), cannot inspect HTTP paths/headers.
- **L7 Load Balancer (HTTP/gRPC — Envoy, NGINX, ALB, Cloudflare):** Path/header routing, TLS termination, HTTP/2 & HTTP/3, canary traffic splitting, WAF integration.
- **Routing algorithm:** Default to **Least Connections** (or **Power of Two Random Choices**) over plain Round Robin when request latencies vary; use **Consistent Hashing** only when routing to stateful caches/WebSocket gateways.

#### CDN and Direct Object Uploads
- **Pull CDN** (default): Edge caches on first miss respecting `Cache-Control` (`s-maxage`, `stale-while-revalidate`) and `Vary`; ideal for media, static bundles, and public cacheable GET responses.
- **Push CDN:** Pre-upload immutable release artifacts or large media packages proactively.
- **Large files (video, exports, documents):** Never proxy gigabyte uploads through API app servers — issue short-lived **presigned multipart URLs** directly to Object Storage, then trigger async processing via upload-completion webhooks/events.

#### Distributed Rate Limiting
Choose the algorithm to match your abuse & burst tolerance, executed **atomically in Redis via Lua** across all replicas (never in-process memory):

| Algorithm | Behavior | Best For |
|---|---|---|
| **Token Bucket** | Allows controlled bursts up to bucket capacity, refills at steady rate | Public REST APIs needing burst tolerance |
| **Sliding Window Counter** | Weighted overlap of current + previous window; O(1) memory, avoids fixed-window 2× boundary burst | General API/tenant quotas with smooth accuracy |
| **Leaky Bucket / Queue** | Enforces strict constant outflow rate | Protecting fragile downstream legacy APIs |

Always return `429 Too Many Requests` with `Retry-After` and `X-RateLimit-Remaining` headers; decide explicitly whether rate-limiter outages **fail open** (availability priority) or **fail closed** (auth/billing security priority).

#### Distributed Unique IDs (Coordination-Free, Time-Sortable)
Auto-increment primary keys become a write bottleneck across shards and leak business volume externally. Choose:
- **UUIDv7 (RFC 9562 — recommended default):** 128-bit, time-ordered prefix (B-tree index-friendly, avoids random UUIDv4 page splits), zero coordination.
- **64-bit Snowflake ID:** `1 unused bit | 41-bit ms timestamp | 10-bit datacenter+worker ID | 12-bit sequence` (`4,096 IDs/ms/worker`, fits in `BIGINT`). Requires handling NTP clock rollback (wait or reject on backward clock jump).

#### High-Fan-Out & Burst Patterns
- **Fan-out on write (push) vs. fan-out on read (pull):** Precompute feeds on write for normal users (`< 10K` followers); merge on read for high-follower "celebrity" accounts (**hybrid fan-out**) so one celebrity post never triggers 50M synchronous writes.
- **Flash sales / hot inventory:** Absorb traffic spikes at the edge (CDN + queue + atomic Redis Lua inventory reservation) before draining confirmed orders asynchronously to the relational ledger.

Worked implementations across Go (Redis Lua Token Bucket), C# (Consistent Hashing Ring with virtual nodes), Java (64-bit Snowflake generator), TypeScript (Presigned Object Storage uploads), and JavaScript (Flash-Sale atomic Redis Lua reservation) live in [references/scaling-patterns.md](references/scaling-patterns.md).

### Step 4: Single-Point-of-Failure & Multi-Region Audit

Walk every box in your architecture diagram and answer:
1. **What fails if one process, one AZ, or one region dies?** (Multi-AZ primary + standby, multi-node Redis, multi-broker Kafka/RabbitMQ, redundant LBs)
2. **What is our RPO (max data loss) and RTO (max recovery time)?**
3. **What degrades gracefully?** If Redis, Recommendations, or Search fails, does checkout still succeed via circuit-breaker fallback?
4. **Where is the next bottleneck at 10× current traffic?** Write the exact metric that triggers the next tier upgrade into an ADR (`documentation-and-adrs`).

## See Also

- Worked scaling code samples (Go, C#, Java, TypeScript, JavaScript): [references/scaling-patterns.md](references/scaling-patterns.md)
- Complete scale-readiness gate: `references/shared/system-design-and-scaling-checklist.md`
- Deep Redis data structures, cache defenses & distributed locks: `redis-and-distributed-caching`
- Database selection, read replicas, partitioning, sharding, NoSQL & Time-Series: `data-storage-sharding-and-nosql`
- Microservices, Kafka, RabbitMQ & resilience pipelines: `microservices-and-event-driven`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "Let's shard and go multi-region active-active from day one" | Premature distribution multiplies operational cost, cross-shard bugs, and latency. Follow the scaling ladder and document clear upgrade triggers. |
| "Skip the capacity math — we'll just autoscale" | Autoscaling stateless pods does nothing when your database write IOPS, network egress, or cache RAM hits its ceiling. Five minutes of QPS/storage math prevents architectural dead ends. |
| "Sticky sessions on the load balancer are simpler than Redis sessions" | Sticky sessions break zero-downtime deploys, skew load unevenly, and drop active users whenever a pod recycles. Keep app tiers stateless. |
| "UUIDv4 is fine as a clustered primary key at 100M rows" | Random UUIDv4 causes severe B-tree index fragmentation and page splits under high write rates. Use time-ordered UUIDv7 or 64-bit Snowflake IDs. |
| "Stream large file uploads through our API gateway first" | Proxying large uploads ties up API worker memory and sockets. Issue short-lived presigned URLs directly to Object Storage. |

## Red Flags

- Architecture proposed with zero QPS, peak QPS, storage, or bandwidth numbers
- Stateful in-memory sessions, local disk uploads, or per-instance rate-limit counters behind a load balancer
- Sharding or active-active multi-region introduced before exhausting vertical scaling, indexing, caching, and read replicas
- Fixed-window rate limiter allowing 2× bursts across window boundaries, or non-atomic `GET` + `INCR` race conditions
- Single-AZ primary database or un-replicated broker on a service claiming 99.99% availability
- Fan-out-on-write applied blindly to high-follower / celebrity accounts
- No documented fallback behavior when cache or non-critical downstream dependencies go offline

## Verification

Before finalizing a scalable backend architecture or ADR:

- [ ] Back-of-the-envelope numbers exist for avg/peak QPS, 1–5 year storage, bandwidth, and working-set cache RAM
- [ ] Target availability SLA and p95/p99 latency budgets are explicitly documented
- [ ] Architecture matches the right tier on the scaling ladder with explicit trigger metrics for the next tier
- [ ] Application tier is stateless behind L4/L7 load balancing with separate readiness/liveness probes
- [ ] Static assets and large uploads are offloaded to CDN and Object Storage presigned URLs
- [ ] Rate limiting is atomic in a shared store with explicit fail-open/fail-closed policy
- [ ] Distributed IDs are time-ordered (UUIDv7 / Snowflake) and clock-skew safe
- [ ] Every tier has been audited for single points of failure, RPO/RTO, and graceful degradation
