# System Design and Scaling Patterns

Worked polyglot implementations for `system-design-and-scaling` across Go, C#, Java, TypeScript, and JavaScript. Open the section you need — it is not meant to be read top to bottom.

Complete scale-readiness gate lives in `../references/shared/system-design-and-scaling-checklist.md`.

## Atomic Distributed Token-Bucket Rate Limiter

### Go (Redis + Lua — single atomic round trip, zero race conditions)

```go
package ratelimit

import (
	"context"
	"time"

	"github.com/redis/go-redis/v9"
)

// Atomic token bucket: refills based on elapsed time and consumes 1 token if available.
var tokenBucketScript = redis.NewScript(`
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_sec = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local ttl_ms = tonumber(ARGV[4])

local data = redis.call("HMGET", key, "tokens", "ts")
local tokens = tonumber(data[1])
local last_ts = tonumber(data[2])

if not tokens then
  tokens = capacity
  last_ts = now_ms
else
  local elapsed_sec = math.max(0, (now_ms - last_ts) / 1000.0)
  tokens = math.min(capacity, tokens + elapsed_sec * refill_per_sec)
  last_ts = now_ms
end

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call("HSET", key, "tokens", tokens, "ts", last_ts)
redis.call("PEXPIRE", key, ttl_ms)
return {allowed, math.floor(tokens)}
`)

type Decision struct {
	Allowed   bool
	Remaining int64
}

func Allow(ctx context.Context, rdb *redis.Client, key string, capacity int, refillPerSec float64) (Decision, error) {
	nowMs := time.Now().UnixMilli()
	ttlMs := int64((float64(capacity)/refillPerSec)*1000.0) * 2
	res, err := tokenBucketScript.Run(ctx, rdb, []string{key}, capacity, refillPerSec, nowMs, ttlMs).Int64Slice()
	if err != nil {
		return Decision{}, err
	}
	return Decision{Allowed: res[0] == 1, Remaining: res[1]}, nil
}
```

## Consistent Hashing Ring with Virtual Nodes

Minimizes key remapping (`~1/N` keys move when adding/removing a node) and prevents hotspot skew via virtual nodes (typically 100–200 replicas per physical server).

### C# (.NET)

```csharp
using System.IO.Hashing;
using System.Text;

public sealed class ConsistentHashRing
{
    private readonly SortedDictionary<uint, string> _ring = new();
    private readonly uint[] _sortedKeys;
    private readonly int _virtualNodes;

    public ConsistentHashRing(IEnumerable<string> physicalNodes, int virtualNodes = 150)
    {
        _virtualNodes = virtualNodes;
        foreach (var node in physicalNodes)
        {
            for (var i = 0; i < _virtualNodes; i++)
            {
                var hash = Hash($"{node}#{i}");
                _ring[hash] = node;
            }
        }
        _sortedKeys = _ring.Keys.ToArray();
    }

    public string ResolveNode(string partitionKey)
    {
        if (_sortedKeys.Length == 0) throw new InvalidOperationException("Hash ring is empty.");
        var hash = Hash(partitionKey);
        var idx = Array.BinarySearch(_sortedKeys, hash);
        if (idx < 0) idx = ~idx;
        if (idx == _sortedKeys.Length) idx = 0; // Wrap around the ring
        return _ring[_sortedKeys[idx]];
    }

    private static uint Hash(string value) => XxHash32.HashToUInt32(Encoding.UTF8.GetBytes(value));
}
```

## Coordination-Free 64-Bit Snowflake ID Generator

Generates up to 4,096 time-sortable 64-bit IDs per millisecond per worker (`1 bit sign | 41 bits ms | 5 bits datacenter | 5 bits worker | 12 bits sequence`) with explicit clock-rollback protection.

### Java

```java
public final class SnowflakeIdGenerator {
    private static final long CUSTOM_EPOCH = 1704067200000L; // 2024-01-01T00:00:00Z
    private static final long SEQUENCE_MASK = (1L << 12) - 1;

    private final long nodeBits; // (datacenterId << 5) | workerId
    private long lastTimestamp = -1L;
    private long sequence = 0L;

    public SnowflakeIdGenerator(long datacenterId, long workerId) {
        if (datacenterId < 0 || datacenterId > 31 || workerId < 0 || workerId > 31) {
            throw new IllegalArgumentException("datacenterId and workerId must be in [0, 31]");
        }
        this.nodeBits = (datacenterId << 17) | (workerId << 12);
    }

    public synchronized long nextId() {
        long now = System.currentTimeMillis();
        if (now < lastTimestamp) {
            throw new IllegalStateException("Clock moved backwards by " + (lastTimestamp - now) + "ms");
        }
        if (now == lastTimestamp) {
            sequence = (sequence + 1) & SEQUENCE_MASK;
            if (sequence == 0) {
                while ((now = System.currentTimeMillis()) <= lastTimestamp) {
                    Thread.onSpinWait();
                }
            }
        } else {
            sequence = 0L;
        }
        lastTimestamp = now;
        return ((now - CUSTOM_EPOCH) << 22) | nodeBits | sequence;
    }
}
```

## Direct-to-Object-Storage Presigned Upload

Keep gigabyte payloads off application servers by issuing short-lived, size- and content-type-bounded presigned URLs, then validating and processing asynchronously after upload completes.

### TypeScript (AWS S3 SDK v3)

```typescript
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';

const ALLOWED_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg']);

export async function createUploadGrant(
  s3: S3Client,
  bucket: string,
  tenantId: string,
  contentType: string,
  contentLength: number,
) {
  if (!ALLOWED_TYPES.has(contentType) || contentLength <= 0 || contentLength > 50 * 1024 * 1024) {
    throw new ValidationError('Unsupported media type or size limit exceeded');
  }
  const objectKey = `uploads/${tenantId}/${crypto.randomUUID()}`;
  const cmd = new PutObjectCommand({
    Bucket: bucket,
    Key: objectKey,
    ContentType: contentType,
    ContentLength: contentLength,
  });
  const uploadUrl = await getSignedUrl(s3, cmd, { expiresIn: 300 }); // 5-minute expiry
  return { objectKey, uploadUrl, expiresInSeconds: 300 };
}
```

## Flash-Sale Atomic Inventory Reservation

Absorb sudden 100× checkout spikes in Redis before asynchronously persisting confirmed orders to PostgreSQL via a queue/outbox, preventing database row-lock meltdowns and overselling.

### JavaScript (Node.js + `ioredis` Lua atomic reservation)

```javascript
// Atomic check-and-decrement + per-user purchase guard inside one Redis Lua execution
const RESERVE_STOCK_LUA = `
local stockKey = KEYS[1]
local buyersKey = KEYS[2]
local userId = ARGV[1]
local qty = tonumber(ARGV[2])

if redis.call("SISMEMBER", buyersKey, userId) == 1 then
  return -2 -- duplicate purchase by same user
end

local remaining = tonumber(redis.call("GET", stockKey) or "0")
if remaining < qty then
  return -1 -- sold out
end

redis.call("DECRBY", stockKey, qty)
redis.call("SADD", buyersKey, userId)
return remaining - qty
`;

export async function tryReserveFlashSaleItem(redis, skuId, userId, qty = 1) {
  const result = await redis.eval(
    RESERVE_STOCK_LUA,
    2,
    `flash:{${skuId}}:stock`,
    `flash:{${skuId}}:buyers`,
    userId,
    qty,
  );
  if (result === -2) return { status: 'ALREADY_RESERVED' };
  if (result === -1) return { status: 'SOLD_OUT' };
  return { status: 'RESERVED', remaining: Number(result) };
}
```
