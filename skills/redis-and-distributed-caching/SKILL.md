---
name: redis-and-distributed-caching
description: Architects Redis and distributed caching layers, data structures, eviction policies, cache failure defenses, and distributed locks. Use when designing Redis caching topologies, choosing Redis vs Memcached or Redis data structures (ZSET, Hash, HyperLogLog, Streams, Bloom filters), defending against cache penetration, hot-key breakdown, or cache avalanche, or implementing distributed locks with fencing tokens and Redis Sentinel or Cluster.
---

# Redis and Distributed Caching

## Overview

A well-designed Redis tier absorbs 80–95% of read load at sub-millisecond latency; a poorly designed one causes cross-tenant data leaks, OOM crashes, or thundering-herd database outages the moment hot keys expire. Choose the right Redis data structure, design tenant-safe versioned keys, configure bounded memory and eviction, defend explicitly against penetration, breakdown, and avalanche, and treat distributed locks with fencing tokens rather than blind TTL assumptions.

## When to Use

- Designing an application caching layer (L1 in-process + L2 Redis/Valkey, or Memcached)
- Selecting Redis data structures (Strings, Hashes, Sorted Sets, HyperLogLog, Bitmaps, Geospatial, Streams, Bloom filters)
- Hardening caches against **Cache Penetration**, **Cache Breakdown (Hot-Key Stampede)**, and **Cache Avalanche**
- Implementing distributed locks (`SET NX PX` + Lua token check + fencing tokens)
- Configuring Redis memory caps (`maxmemory-policy`), persistence (RDB vs. AOF), Sentinel HA, or Redis Cluster hash slots

**When NOT to use:**
- Do not use Redis as a primary durable financial ledger — use a relational database with ACID transactions (`database-and-code-first-migrations`).
- For broad QPS/storage math, load balancers, CDN, and multi-region scale tiers, use `system-design-and-scaling`.
- For choosing between SQL, NoSQL, Time-Series, and database sharding, use `data-storage-sharding-and-nosql`.

## Process

### Step 1: Choose the Cache Engine and Topology

| Option | Strengths | Best For |
|---|---|---|
| **In-Process L1 (Caffeine / `IMemoryCache` / LRU)** | Zero network RTT (nanoseconds), zero infrastructure | Small, hot, immutable or short-TTL reference data (JWKS keys, feature configs) |
| **Redis / Valkey (L2 Shared)** | Sub-ms RTT, rich data structures, Lua atomicity, Sentinel/Cluster HA, optional AOF/RDB | Shared API cache, sessions, rate limiters, leaderboards, distributed locks, pub/sub |
| **Memcached** | Multi-threaded simplicity, predictable slab memory for pure key-value strings | High-throughput pure string/blob caching where persistence & complex structures aren't needed |
| **Two-Tier (L1 + L2)** | L1 absorbs extreme hot keys; L2 shares state across pods (invalidate L1 via short TTL or Redis Pub/Sub) | Ultra-hot read paths (e.g. celebrity profiles, flash-sale catalog metadata) |

### Step 2: Select the Right Redis Data Structure

Never serialize massive nested JSON blobs into one String key when native structures give `O(1)` / `O(log N)` partial updates:

| Use Case | Redis Structure | Complexity & Guardrail |
|---|---|---|
| Serialized DTO / session / feature flag | `STRING` (`GET`/`SET EX`) | Keep values < 100 KB; compress larger payloads |
| Structured object with field-level updates | `HASH` (`HGET`/`HSET`/`HINCRBY`) | Avoid > 10K fields in one hash |
| Leaderboards, priority/delayed queues, sliding windows | `ZSET` (Sorted Set — `ZADD`, `ZRANGE`, `ZREVRANK`) | `O(log N)` updates and range queries |
| Unique visitor / cardinality counts at scale | `HyperLogLog` (`PFADD`, `PFCOUNT`) | ~0.81% error in fixed **12 KB** regardless of cardinality |
| Daily active user flags / cohort intersections | `BITMAP` (`SETBIT`, `BITCOUNT`, `BITOP`) | Dense integer user IDs only; sparse IDs waste memory |
| Nearby venues / spatial radius search | `GEO` (`GEOADD`, `GEOSEARCH`) | Backed by `ZSET` geohash; pair with DB for filtering |
| Lightweight ordered event log / consumer groups | `STREAMS` (`XADD`, `XREADGROUP`, `XACK`) | Trim with `MAXLEN ~` so streams never grow unbounded |
| Existence pre-check against missing keys | `Bloom Filter` (`BF.EXISTS`) | Zero false negatives; tiny memory footprint |

**Hard operational rules:**
- **Never run `KEYS *`, `SMEMBERS`, or `HGETALL` on unbounded keys in production** — Redis is single-threaded for command execution; one `O(N)` scan stalls every client. Use `SCAN` / `HSCAN` / `ZSCAN` with cursors.
- **Avoid big keys (> 1 MB) and hot keys (> 10K RPS on one slot):** Split big collections by bucket/time window and absorb hot keys with L1 local cache or replicated key suffixes.
- **Key naming convention:** `<service>:<domain>:v<version>:<tenantId>:<entityId>` — include every input the value varies on (`tenantId`, `viewerId`, `locale`, `role`) so one tenant never reads another's cached payload.

### Step 3: Pick Caching & Invalidation Strategy

| Strategy | Flow | Consistency & Trade-off |
|---|---|---|
| **Cache-Aside (Lazy)** | Read cache → miss → read DB → populate cache; writes update DB then **delete** cache key | Default choice; tolerates cache outage cleanly. Delete on write rather than updating cache (avoids concurrent write race overwriting newer value) |
| **Write-Through** | App writes cache + DB synchronously | Fresh reads immediately after write; adds cache latency to every write |
| **Write-Behind (Write-Back)** | App writes cache; async worker flushes batched writes to DB | Ultra-fast writes (counters, analytics); risk of data loss if node crashes before flush |
| **Refresh-Ahead** | Background refresh extends hot keys right before TTL expires | Zero latency spikes on hot keys; extra refresh complexity |

Always configure explicit `maxmemory` and a matching `maxmemory-policy`:
- Pure cache instance: `allkeys-lru` or `allkeys-lfu` (LFU beats LRU when burst scans would otherwise evict truly hot keys).
- Mixed cache + persistent keys (e.g. sessions/locks): **separate Redis instances** so cache evictions never drop sessions or locks; if shared, use `volatile-lru` and never set TTL on critical keys.

### Step 4: Defend Against the 3 Classic Cache Failure Modes

| Failure Mode | Symptom | Required Defense |
|---|---|---|
| **Cache Penetration** | Requests for non-existent IDs (bugs or malicious scans) miss cache every time and hammer the DB | Guard lookups with a **Bloom filter** and/or cache an explicit **null sentinel** (`"__NULL__"`) with a short TTL (30–60s); never cache DB errors |
| **Cache Breakdown (Hot-Key Stampede)** | One ultra-hot key expires; thousands of concurrent requests hit the DB simultaneously | Coalesce in-process (`singleflight` / in-flight map), acquire a short distributed rebuild mutex (`SET lock NX PX`), or serve `stale-while-revalidate` with logical expiry |
| **Cache Avalanche** | Thousands of keys expire at the exact same second (or Redis restarts), overwhelming the DB | Add **randomized TTL jitter** (`baseTTL + rand(0..20%)`), stagger warmups, run Sentinel/Cluster HA, and protect DB reads behind a circuit breaker |

### Step 5: Distributed Locks, Fencing Tokens & High Availability

Naive `SET key 1 EX 30` followed by `DEL key` is **unsafe**: if Client A pauses (GC stop-the-world) past 30s, Client B acquires the lock, and Client A wakes up and deletes Client B's lock — or overwrites storage with stale state.

1. **Acquire atomically with a unique owner token:** `SET lock:<resource> <randomUUID> NX PX <ttlMs>`.
2. **Release atomically via Lua script** verifying `GET KEYS[1] == ARGV[1]` before `DEL` so a client never deletes another owner's lock.
3. **Require a monotonic fencing token** (e.g. incremented sequence or DB optimistic `@Version` check) on downstream writes whenever correctness depends on mutual exclusion (billing, inventory, leader writes).
4. **High Availability & Cluster rules:**
   - **Redis Sentinel:** Automatic primary failover for datasets fitting in one node's RAM (simplest HA).
   - **Redis Cluster (16,384 hash slots):** Horizontal RAM/throughput sharding across primaries. Multi-key commands (`MGET`, Lua scripts touching >1 key) require **hash tags** (`order:{tenant42}:stock` and `order:{tenant42}:buyers`) so related keys hash to the same slot.
   - **Persistence:** Pure cache can disable persistence for peak speed; sessions/queues/streams should enable AOF (`appendonly yes`, `appendfsync everysec`).

Worked implementations across Go (safe Lua distributed lock + fencing token), C# (L1+L2 cache with TTL jitter & stampede coalescing), Java (ZSET leaderboard + Bloom filter penetration guard), and TypeScript/JavaScript (`ioredis` pipelining & atomic Lua) live in [references/redis-patterns.md](references/redis-patterns.md).

## See Also

- Worked Redis & caching implementations (Go, C#, Java, TypeScript, JavaScript): [references/redis-patterns.md](references/redis-patterns.md)
- Complete system design & caching checklist: `references/shared/system-design-and-scaling-checklist.md`
- Capacity estimation, load balancers, CDN & distributed rate limiting: `system-design-and-scaling`
- Database selection, read replicas, partitioning & sharding: `data-storage-sharding-and-nosql`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "We'll set the same 1-hour TTL on every key" | Identical TTLs loaded during warmup expire in lockstep, triggering a cache avalanche that knocks down your database. Always add random jitter. |
| "Just `DEL lock` in a `finally` block" | If your worker paused past the lock TTL, `finally` deletes *someone else's* active lock. Always release with a token-checked Lua script. |
| "Redis is fast, so `KEYS user:*` is fine" | `KEYS` blocks Redis's single command thread for hundreds of milliseconds to seconds, stalling every service sharing that cluster. Use `SCAN` or versioned key prefixes. |
| "One Redis instance for cache, sessions, and BullMQ queues saves money" | Under memory pressure, `allkeys-lru` evicts active sessions and queue metadata. Isolate cache from durable queues/locks. |
| "Cache everything to make the API faster" | Caching fast queries or write-heavy records adds network hops, staleness bugs, and memory cost. Cache expensive, read-heavy working sets and monitor hit ratio. |

## Red Flags

- `KEYS *`, `FLUSHALL`, or unbounded `HGETALL`/`SMEMBERS` in application code
- Cache keys missing `tenantId`, `viewerId`, or `locale` on scoped data
- Fixed identical TTLs across bulk-loaded keys with zero random jitter
- No penetration defense (negative caching / Bloom filter) on public lookup endpoints
- No stampede defense (`singleflight` / mutex / SWR) on hot keys
- Distributed locks released with bare `DEL` instead of token-checked Lua, or used for correctness without fencing tokens
- Cache and durable job queues sharing one Redis instance with `allkeys-lru` eviction
- Unmonitored cache hit rate, eviction rate, or `used_memory / maxmemory` ratio

## Verification

Before shipping a Redis or distributed caching tier:

- [ ] Every cache key carries version + all varying dimensions (tenant, viewer, locale, permissions)
- [ ] `maxmemory` and `maxmemory-policy` are explicitly configured; durable queues/locks are isolated from LRU caches
- [ ] Cache penetration, hot-key breakdown (stampede), and avalanche (TTL jitter) defenses are implemented and tested
- [ ] Zero `KEYS *` or unbounded `O(N)` scans exist in code; multi-key Redis Cluster ops use `{hashtag}` slot co-location
- [ ] Distributed locks use `SET NX PX <token>`, Lua compare-and-delete unlock, and fencing tokens for stateful writes
- [ ] Cache hit ratio, eviction count, memory usage, and latency p99 are monitored, and service degrades cleanly if Redis is unreachable
