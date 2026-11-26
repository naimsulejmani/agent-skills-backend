# Microservices, Messaging, and Resilience Patterns

Worked implementations for the `microservices-and-event-driven` skill across Java (Spring Kafka + Resilience4j), JavaScript (`amqplib` RabbitMQ), Go, C# (.NET Polly), and TypeScript. Open the section you need — it is not meant to be read top to bottom.

Shared pre-production checklist lives in `../references/shared/messaging-and-resilience-checklist.md`.

## Kafka Reliable Producer and Manual-Ack Consumer

### Java (Spring Kafka — `acks=all`, idempotent producer, manual ack, DLT)

```yaml
# application.yml
spring:
  kafka:
    producer:
      acks: all
      properties:
        enable.idempotence: true
        max.in.flight.requests.per.connection: 5
    consumer:
      enable-auto-commit: false
      auto-offset-reset: earliest
    listener:
      ack-mode: manual_immediate
```

```java
@Component
public class OrderPlacedConsumer {
    private final InboxRepository inbox;
    private final FulfillmentService fulfillment;

    @RetryableTopic(
        attempts = "4",
        backoff = @Backoff(delay = 1000, multiplier = 2.0, random = true),
        dltStrategy = DltStrategy.FAIL_ON_ERROR,
        exclude = { ValidationException.class, DeserializationException.class }
    )
    @KafkaListener(topics = "orders.placed.v1", groupId = "fulfillment-service")
    public void onOrderPlaced(ConsumerRecord<String, OrderPlacedEvent> record, Acknowledgment ack) {
        OrderPlacedEvent event = record.value();
        // Deduplicate via unique event_id constraint before executing side effects
        if (!inbox.tryClaim(event.eventId(), "fulfillment-service")) {
            ack.acknowledge();
            return;
        }
        fulfillment.createShipment(event.orderId(), event.items());
        ack.acknowledge(); // Commit offset only after durable state change
    }
}
```

## RabbitMQ Publisher Confirms, Prefetch QoS, and DLX

### JavaScript (Node.js + `amqplib` — durable DLX topology, prefetch cap, manual ack/nack)

```javascript
export async function setupOrderConsumer(connection, handler) {
  const ch = await connection.createConfirmChannel();

  // Dead-letter exchange & queue for poison messages
  await ch.assertExchange('orders.dlx', 'direct', { durable: true });
  await ch.assertQueue('orders.fulfillment.dlq', { durable: true });
  await ch.bindQueue('orders.fulfillment.dlq', 'orders.dlx', 'orders.fulfillment');

  // Primary durable queue wired to DLX
  await ch.assertExchange('orders.events', 'topic', { durable: true });
  await ch.assertQueue('orders.fulfillment', {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': 'orders.dlx',
      'x-dead-letter-routing-key': 'orders.fulfillment',
    },
  });
  await ch.bindQueue('orders.fulfillment', 'orders.events', 'order.placed.*');

  // Cap unacked messages per worker for backpressure
  await ch.prefetch(20);

  await ch.consume('orders.fulfillment', async (msg) => {
    if (!msg) return;
    try {
      await handler(JSON.parse(msg.content.toString('utf8')), msg.properties.headers);
      ch.ack(msg);
    } catch (err) {
      // Never requeue poison/validation errors in an infinite tight loop
      const shouldRequeue = err.isTransient && (msg.properties.headers['x-retry-count'] ?? 0) < 3;
      ch.nack(msg, false, shouldRequeue);
    }
  }, { noAck: false });
}
```

## Go Kafka Consumer with Context Cancellation and Partition Ordering

```go
// Go (franz-go): manual commit after handling, preserving per-key partition order
func consumeLoop(ctx context.Context, client *kgo.Client, handler func(context.Context, *kgo.Record) error) error {
	for {
		fetches := client.PollFetches(ctx)
		if err := fetches.Err(); errors.Is(err, context.Canceled) {
			return nil // Graceful SIGTERM shutdown
		}
		var iterErr error
		fetches.EachRecord(func(rec *kgo.Record) {
			if iterErr != nil {
				return
			}
			if err := handler(ctx, rec); err != nil {
				iterErr = err
				return
			}
		})
		if iterErr != nil {
			return iterErr // Route poison pill to DLT inside handler; fail fast on infra error
		}
		if err := client.CommitUncommittedOffsets(ctx); err != nil {
			return err
		}
	}
}
```

## Resilience Policies (Timeout, Jittered Retry, Circuit Breaker, Bulkhead)

### C# (.NET 8/9 — `Microsoft.Extensions.Http.Resilience` / Polly v8)

```csharp
// Configure resilient outbound HTTP client with layered timeout, jittered retry, and circuit breaker
builder.Services.AddHttpClient<IInventoryClient, InventoryClient>(client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Services:InventoryUrl"]!);
})
.AddResilienceHandler("inventory-pipeline", pipeline =>
{
    pipeline.AddTotalTimeout(TimeSpan.FromSeconds(8)); // Overall budget across attempts
    pipeline.AddConcurrencyLimiter(permitLimit: 50, queueLimit: 25); // Bulkhead isolation
    pipeline.AddRetry(new HttpRetryStrategyOptions
    {
        MaxRetryAttempts = 3,
        BackoffType = DelayBackoffType.Exponential,
        UseJitter = true,
        Delay = TimeSpan.FromMilliseconds(200),
        // Retry only transient status codes / network failures on safe or idempotent requests
        ShouldHandle = args => ValueTask.FromResult(
            args.Outcome.Result?.StatusCode is HttpStatusCode.TooManyRequests
                or HttpStatusCode.ServiceUnavailable
                or HttpStatusCode.GatewayTimeout
            || args.Outcome.Exception is HttpRequestException or TimeoutRejectedException),
    });
    pipeline.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
    {
        FailureRatio = 0.5,
        MinimumThroughput = 20,
        SamplingDuration = TimeSpan.FromSeconds(30),
        BreakDuration = TimeSpan.FromSeconds(15),
    });
    pipeline.AddTimeout(TimeSpan.FromSeconds(2)); // Per-attempt timeout
});
```

### TypeScript (Validating Incoming Broker Events at the Boundary)

```typescript
import { z } from 'zod';

const OrderPlacedEnvelopeSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.literal('orders.order.placed.v1'),
  schemaVersion: z.number().int().positive(),
  occurredAt: z.string().datetime(),
  correlationId: z.string().min(1),
  aggregateId: z.string().min(1),
  payload: z.object({
    orderId: z.string().uuid(),
    tenantId: z.string().uuid(),
    totalCents: z.number().int().nonnegative(),
  }),
});

export function parseOrderPlacedEvent(raw: Buffer) {
  // Invalid payloads fail fast and route straight to DLQ/DLT without retrying
  const parsed = OrderPlacedEnvelopeSchema.safeParse(JSON.parse(raw.toString('utf8')));
  if (!parsed.success) {
    throw new NonRetryablePoisonMessageError('Schema validation failed', parsed.error.flatten());
  }
  return parsed.data;
}
```
