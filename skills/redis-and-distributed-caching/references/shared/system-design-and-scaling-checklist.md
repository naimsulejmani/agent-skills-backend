# System Design and Scaling Checklist

Quick reference checklist for backend architecture at scale: capacity planning, load balancers, CDN, Redis caching defenses, database selection, replication, partitioning, sharding, NoSQL, and time-series storage. Use alongside `system-design-and-scaling`, `redis-and-distributed-caching`, and `data-storage-sharding-and-nosql`.

## Table of Contents

- [Capacity and Back-of-the-Envelope Estimation](#capacity-and-back-of-the-envelope-estimation)
- [Edge, Load Balancing, and CDN](#edge-load-balancing-and-cdn)
- [Rate Limiting and Distributed IDs](#rate-limiting-and-distributed-ids)
- [Redis and Caching Defenses](#redis-and-caching-defenses)
- [Storage Selection, Replication, and Sharding](#storage-selection-replication-and-sharding)
- [NoSQL and Time-Series Architecture](#nosql-and-time-series-architecture)
- [Single Points of Failure and Multi-Region Audit](#single-points-of-failure-and-multi-region-audit)

## Capacity and Back-of-the-Envelope Estimation

- [ ] Read/write ratio, DAU, average QPS, and peak QPS (2×–5× average, or event-spike multiplier) estimated before choosing architecture tiers
- [ ] Storage footprint projected for 1 year and 5 years (raw data + indexes + replicas + WAL/backups)
- [ ] Network ingress/egress bandwidth and working-set cache memory (80/20 rule) estimated
- [ ] Target availability SLA (`99.9%` vs. `99.95%` vs. `99.99%`) and latency SLOs (`p50`, `p95`, `p99`) stated explicitly
- [ ] Architecture starts at the simplest tier that satisfies 12–24 months of projected growth (no premature sharding or multi-region complexity)

## Edge, Load Balancing, and CDN

- [ ] Application servers are completely stateless (sessions/state moved to Redis or signed tokens) so horizontal autoscaling adds capacity linearly
- [ ] Load balancer layer chosen intentionally: L4 (TCP/UDP passthrough, high PPS) vs. L7 (HTTP/gRPC routing, TLS termination, health checks)
- [ ] Health checks separate liveness from readiness so degraded nodes drain out of load-balancer pools cleanly
- [ ] Static assets, media, and public cacheable reads served via CDN (explicit `Cache-Control`, `ETag`/`Vary`, versioned asset URLs or `Surrogate-Key` invalidation)
- [ ] Large file uploads bypass app servers using direct-to-object-storage presigned URLs (multipart upload)

## Rate Limiting and Distributed IDs

- [ ] Rate-limiting algorithm chosen for traffic profile (Token Bucket for controlled bursts, Sliding Window Counter for smooth edge accuracy)
- [ ] Multi-instance rate limits execute atomically in a shared store (Redis + Lua) and return `429 Too Many Requests` + `Retry-After` / `X-RateLimit-*` headers
- [ ] Distributed primary IDs chosen for sortability and coordination-free generation (UUIDv7 or 64-bit Snowflake; clock-skew handling documented)

## Redis and Caching Defenses

- [ ] Redis data structure fits the access pattern (String, Hash, `ZSET`, HyperLogLog, Bitmap, Streams, Bloom Filter) — no `KEYS *`, no unbounded giant hot keys
- [ ] Explicit `maxmemory` ceiling and eviction policy (`allkeys-lru`, `allkeys-lfu`, `volatile-lru`) configured
- [ ] **Cache penetration** guarded via Bloom filter and/or short-TTL negative sentinel caching
- [ ] **Cache breakdown / hot-key stampede** guarded via singleflight / mutex recompute or `stale-while-revalidate`
- [ ] **Cache avalanche** prevented via randomized TTL jitter (`base + rand(0..20%)`) and circuit-breaker DB protection
- [ ] Distributed locks use atomic `SET key token NX PX ttl`, token-checked Lua unlock, and **fencing tokens** for storage safety
- [ ] High availability configured (Sentinel or Redis Cluster with `{hashtag}` key co-location for multi-key commands)

## Storage Selection, Replication, and Sharding

- [ ] Storage engine matches access patterns (Relational vs. Key-Value vs. Document vs. Wide-Column vs. Time-Series vs. Search vs. Object Storage)
- [ ] Read replicas used before sharding; replication lag handled explicitly (read-your-own-writes routed to primary or LSN-pinned)
- [ ] Isolation level chosen intentionally (`Read Committed`, `Repeatable Read`, or `Serializable`) and optimistic/pessimistic locking documented
- [ ] Vertical partitioning (splitting large blobs to object storage) and horizontal declarative partitioning evaluated before full sharding
- [ ] If sharded: shard key provides high cardinality, uniform write distribution, and aligns with primary lookup queries (hot/celebrity keys mitigated via salting or dedicated routing)
- [ ] Resharding strategy uses consistent hashing with virtual nodes or logical shards mapped to physical nodes

## NoSQL and Time-Series Architecture

- [ ] For AP/distributed NoSQL stores: `N`, `W`, `R` quorum values documented (`W + R > N` for strong reads; eventual consistency trade-offs accepted where `W + R <= N`)
- [ ] Access patterns modeled upfront (partition key + sort key; denormalized read views kept fresh via async events/outbox)
- [ ] For Time-Series workloads: time-chunked partitioning/hypertables, compression, downsampling/continuous rollups, and automated retention policies configured
- [ ] High-cardinality tags/labels bounded to prevent series explosion

## Single Points of Failure and Multi-Region Audit

- [ ] Every tier (DNS, LB, API, Cache, Broker, Primary DB, Workers) reviewed for single points of failure across availability zones
- [ ] Multi-region strategy (Active-Passive DR vs. Active-Active GeoDNS) states RPO, RTO, conflict-resolution rules, and cross-region replication cost
- [ ] Degradation plan documented: what still works if Redis, Search, CDN, or a downstream region goes offline
