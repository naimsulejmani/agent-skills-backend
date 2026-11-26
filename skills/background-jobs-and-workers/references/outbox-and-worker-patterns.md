# Transactional Outbox, Scheduler, and Worker Patterns

Worked implementations for the `background-jobs-and-workers` skill across C# (.NET EF Core + `BackgroundService`), Go (`pgx` `FOR UPDATE SKIP LOCKED` relay + graceful drain), Java (Spring Boot + ShedLock), and TypeScript/JavaScript (BullMQ).

Shared operations checklist lives in `../references/shared/messaging-and-resilience-checklist.md`.

## Transactional Outbox Schema (PostgreSQL)

```sql
CREATE TABLE outbox_messages (
    id             UUID        PRIMARY KEY,
    aggregate_id   TEXT        NOT NULL,
    event_type     TEXT        NOT NULL,
    payload        JSONB       NOT NULL,
    traceparent    TEXT,
    occurred_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at   TIMESTAMPTZ,
    retry_count    INT         NOT NULL DEFAULT 0,
    last_error     TEXT
);

-- Partial index keeps relay polling fast even as historical published rows accumulate
CREATE INDEX idx_outbox_unpublished
    ON outbox_messages (occurred_at)
    WHERE published_at IS NULL;
```

## Atomic Entity + Outbox Write

### C# (.NET / EF Core — Single Transaction Save)

```csharp
public sealed class OrderService(AppDbContext db)
{
    public async Task<Order> PlaceOrderAsync(PlaceOrderCommand cmd, string? traceparent, CancellationToken ct)
    {
        var order = Order.Create(cmd.TenantId, cmd.Items);
        var outboxMessage = new OutboxMessage
        {
            Id = Guid.CreateVersion7(),
            AggregateId = order.Id.ToString(),
            EventType = "orders.order.placed.v1",
            Payload = JsonSerializer.Serialize(new OrderPlacedPayload(order.Id, order.TenantId, order.TotalCents)),
            Traceparent = traceparent,
            OccurredAt = DateTimeOffset.UtcNow,
        };

        db.Orders.Add(order);
        db.OutboxMessages.Add(outboxMessage);

        // EF Core wraps SaveChangesAsync in a single DB transaction: both commit or both roll back
        await db.SaveChangesAsync(ct);
        return order;
    }
}
```

## Concurrent-Safe Outbox Relay with Graceful Shutdown

### Go (`pgxpool` + `FOR UPDATE SKIP LOCKED` + `SIGTERM` drain)

```go
// PollBatch claims unpublished rows safely across multiple relay replicas without blocking each other.
func (r *OutboxRelay) ProcessBatch(ctx context.Context) (int, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx, `
		SELECT id, aggregate_id, event_type, payload, COALESCE(traceparent, '')
		FROM outbox_messages
		WHERE published_at IS NULL AND retry_count < 10
		ORDER BY occurred_at ASC
		LIMIT 50
		FOR UPDATE SKIP LOCKED
	`)
	if err != nil {
		return 0, err
	}
	msgs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[OutboxRow])
	if err != nil || len(msgs) == 0 {
		return 0, err
	}

	for _, msg := range msgs {
		if pubErr := r.publisher.Publish(ctx, msg); pubErr != nil {
			_, _ = tx.Exec(ctx, `
				UPDATE outbox_messages
				SET retry_count = retry_count + 1, last_error = $2
				WHERE id = $1
			`, msg.ID, pubErr.Error())
			continue
		}
		if _, err := tx.Exec(ctx, `UPDATE outbox_messages SET published_at = NOW() WHERE id = $1`, msg.ID); err != nil {
			return 0, err
		}
	}
	return len(msgs), tx.Commit(ctx)
}

// Run loops until SIGTERM cancels ctx, letting the active batch finish cleanly.
func (r *OutboxRelay) Run(ctx context.Context) error {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			if _, err := r.ProcessBatch(ctx); err != nil && !errors.Is(err, context.Canceled) {
				slog.ErrorContext(ctx, "outbox_relay_batch_failed", "err", err)
			}
		}
	}
}
```

## Distributed Lock for Multi-Replica Scheduled Jobs

### Java (Spring Boot + ShedLock)

```java
@Component
public class DailyInvoiceReconciliationJob {
    private final ReconciliationService service;

    // ShedLock guarantees at most one replica executes this schedule per window.
    // lockAtMostFor releases the lock if the pod crashes; lockAtLeastFor prevents clock-skew double runs.
    @Scheduled(cron = "0 0 2 * * *", zone = "UTC")
    @SchedulerLock(
        name = "daily_invoice_reconciliation",
        lockAtMostFor = "PT25M",
        lockAtLeastFor = "PT2M"
    )
    public void runDailyReconciliation() {
        LocalDate targetDay = LocalDate.now(ZoneOffset.UTC).minusDays(1);
        // Service method is also idempotent by targetDay key
        service.reconcileForDate(targetDay);
    }
}
```

## Durable Job Queue Worker with Concurrency Cap and Graceful Drain

### TypeScript / JavaScript (Node.js + BullMQ)

```typescript
import { Worker, UnrecoverableError } from 'bullmq';

const worker = new Worker(
  'invoice-exports',
  async (job) => {
    const { exportId, tenantId, correlationId } = job.data;
    if (!exportId || !tenantId) {
      // Permanent validation failure — skip retries and move immediately to failed/DLQ
      throw new UnrecoverableError('Missing exportId or tenantId');
    }
    await exportService.generateCsvIdempotently({ exportId, tenantId, correlationId });
  },
  {
    connection: redisConnection,
    concurrency: 5, // Bound concurrency to DB/S3 capacity
    lockDuration: 60_000, // Lease duration > expected job runtime
  },
);

// Enqueue options: { jobId: `export:${exportId}`, attempts: 5, backoff: { type: 'exponential', delay: 2000 } }

async function shutdown(signal: string) {
  logger.info({ event: 'worker_shutdown_start', signal });
  await worker.close(); // Stops fetching new jobs and waits for active jobs to finish
  await db.end();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
```
