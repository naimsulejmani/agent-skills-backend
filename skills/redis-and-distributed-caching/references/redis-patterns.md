# Redis and Distributed Caching Patterns

Worked implementations for `redis-and-distributed-caching` across Go, C#, Java, TypeScript, and JavaScript.

Complete caching and scaling gate lives in `../references/shared/system-design-and-scaling-checklist.md`.

## Safe Distributed Lock with Token-Checked Lua Unlock & Fencing Token

### Go (`go-redis/v9`)

```go
package redislock

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"
)

var ErrLockNotAcquired = errors.New("lock already held")

// Only delete the key if the caller still owns the lock token (atomic in Lua).
var unlockScript = redis.NewScript(`
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`)

type Lease struct {
	Key          string
	Token        string
	FencingToken int64 // Monotonic token verified by storage layer (WHERE version < $fencing)
}

func Acquire(ctx context.Context, rdb *redis.Client, resource string, ttl time.Duration) (Lease, error) {
	token := randomHex(16)
	lockKey := "lock:{" + resource + "}"
	ok, err := rdb.SetNX(ctx, lockKey, token, ttl).Result()
	if err != nil {
		return Lease{}, err
	}
	if !ok {
		return Lease{}, ErrLockNotAcquired
	}
	// Monotonic fencing counter in same hash slot guards against GC-paused stale writers
	fence, err := rdb.Incr(ctx, "fence:{"+resource+"}").Result()
	if err != nil {
		_ = Release(ctx, rdb, Lease{Key: lockKey, Token: token})
		return Lease{}, err
	}
	return Lease{Key: lockKey, Token: token, FencingToken: fence}, nil
}

func Release(ctx context.Context, rdb *redis.Client, lease Lease) error {
	return unlockScript.Run(ctx, rdb, []string{lease.Key}, lease.Token).Err()
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
```

## Two-Tier L1/L2 Cache with TTL Jitter, Negative Caching & Stampede Coalescing

### C# (.NET — `IMemoryCache` + `StackExchange.Redis` + single-flight `SemaphoreSlim`)

```csharp
public sealed class ProductCacheService(
    IMemoryCache l1,
    IDatabase redis,
    IProductRepository repo)
{
    private const string NullSentinel = "__NULL__";
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _locks = new();

    public async Task<ProductDto?> GetAsync(Guid tenantId, Guid productId, CancellationToken ct)
    {
        var key = $"catalog:v2:{tenantId}:{productId}";

        // 1. L1 local cache absorbs hot keys with zero network hops
        if (l1.TryGetValue(key, out ProductDto? local)) return local;

        // 2. L2 Redis cache (handles negative sentinel against cache penetration)
        var raw = await redis.StringGetAsync(key);
        if (raw.HasValue)
        {
            if (raw == NullSentinel) return null;
            var hit = JsonSerializer.Deserialize<ProductDto>(raw!)!;
            l1.Set(key, hit, TimeSpan.FromSeconds(15));
            return hit;
        }

        // 3. In-process stampede guard (breakdown protection): one DB load per hot key
        var gate = _locks.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            raw = await redis.StringGetAsync(key);
            if (raw.HasValue) return raw == NullSentinel ? null : JsonSerializer.Deserialize<ProductDto>(raw!);

            var entity = await repo.FindAsync(tenantId, productId, ct);
            if (entity is null)
            {
                // Short negative TTL prevents cache penetration while allowing new records soon
                await redis.StringSetAsync(key, NullSentinel, TimeSpan.FromSeconds(45));
                return null;
            }

            // Randomized TTL jitter (+0..20%) prevents synchronized cache avalanche
            var jitterSeconds = Random.Shared.Next(0, 60);
            var ttl = TimeSpan.FromSeconds(300 + jitterSeconds);
            await redis.StringSetAsync(key, JsonSerializer.Serialize(entity), ttl);
            l1.Set(key, entity, TimeSpan.FromSeconds(15));
            return entity;
        }
        finally
        {
            gate.Release();
            _locks.TryRemove(key, out _);
        }
    }
}
```

## Real-Time Leaderboard (`ZSET`) & Penetration Guard

### Java (Spring Data Redis)

```java
@Service
public class LeaderboardService {
    private final StringRedisTemplate redis;

    public LeaderboardService(StringRedisTemplate redis) {
        this.redis = redis;
    }

    // O(log N) score increment with automatic ranking
    public void recordScore(String seasonId, String playerId, double delta) {
        String key = "leaderboard:v1:" + seasonId;
        redis.opsForZSet().incrementScore(key, playerId, delta);
    }

    // O(log N + M) top-N query — never load all players into application memory
    public List<RankedPlayer> topPlayers(String seasonId, int limit) {
        int safeLimit = Math.min(Math.max(limit, 1), 100);
        Set<ZSetOperations.TypedTuple<String>> tuples =
            redis.opsForZSet().reverseRangeWithScores("leaderboard:v1:" + seasonId, 0, safeLimit - 1);
        if (tuples == null) return List.of();
        return tuples.stream()
            .map(t -> new RankedPlayer(t.getValue(), t.getScore() == null ? 0.0 : t.getScore()))
            .toList();
    }
}
```

## Batched Redis Pipelining & Cursor Scanning

### TypeScript / JavaScript (`ioredis` — avoid N round trips and never use `KEYS *`)

```typescript
import type Redis from 'ioredis';

// GOOD: Pipeline reduces 50 network RTTs to 1 round trip
export async function recordFeatureClicks(redis: Redis, tenantId: string, featureIds: string[]) {
  const pipeline = redis.pipeline();
  for (const id of featureIds) {
    pipeline.hincrby(`metrics:v1:{${tenantId}}:clicks`, id, 1);
  }
  pipeline.expire(`metrics:v1:{${tenantId}}:clicks`, 86_400);
  await pipeline.exec();
}

// GOOD: Cursor-based SCAN never blocks the Redis single thread (unlike KEYS *)
export async function* scanKeys(redis: Redis, pattern: string, count = 200): AsyncGenerator<string[]> {
  let cursor = '0';
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', count);
    cursor = nextCursor;
    if (keys.length > 0) yield keys;
  } while (cursor !== '0');
}
```
