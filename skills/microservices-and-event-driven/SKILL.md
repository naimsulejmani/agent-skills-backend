---
name: microservices-and-event-driven
description: Designs resilient microservices and event-driven messaging systems with Kafka, RabbitMQ, sagas, and fault-tolerance patterns. Use when designing microservice boundaries, implementing Kafka topics or consumer groups, configuring RabbitMQ exchanges and dead-letter queues, designing event schemas or sagas, or adding circuit breakers, bulkheads, and retry policies between distributed services.
---

# Microservices and Event-Driven Architecture

## Overview

Distributed systems fail partially, reorder messages, and deliver duplicates. Treat every network hop as unreliable, every service boundary as an independent data owner, and every message broker as at-least-once. Design boundaries, broker topologies, event schemas, sagas, and fault-tolerance controls explicitly so one degraded service never cascades into a platform-wide outage.

## When to Use

- Designing or splitting microservice boundaries and deciding synchronous (HTTP/gRPC) vs. asynchronous (events/commands) communication
- Implementing Apache Kafka producers, consumers, partitions, consumer groups, or Schema Registry contracts
- Implementing RabbitMQ exchanges, queues, publisher confirms, QoS prefetch, and dead-letter exchanges (DLX)
- Coordinating multi-service workflows with Sagas (choreography or orchestration) and compensating actions
- Adding resilience policies (timeouts, retries with jitter, circuit breakers, bulkheads) to inter-service calls

**When NOT to use:**
- Do not split a monolith into microservices without clear team ownership, independent scaling, or fault-isolation needs — a modular monolith with clean internal boundaries is cheaper and faster to operate.
- For transactional outbox relays, durable background jobs, and scheduled workers, use `background-jobs-and-workers`.
- For REST/gRPC endpoint contracts and HTTP idempotency keys, use `api-and-interface-design`.

## Process

### Step 1: Enforce Service and Data Boundaries

Every microservice owns its own database schema (or dedicated database). Never share tables directly across services — shared tables create a **distributed monolith** where one schema change breaks every sibling service.

```
Communication decision:
├── Caller needs an immediate read/validation answer? ──→ Sync HTTP / gRPC (with timeout + circuit breaker)
├── State change notifies other domains ("OrderPlaced")? ──→ Async Domain Event (Kafka / RabbitMQ topic)
└── Long-running multi-service business transaction? ──→ Saga (orchestrated or choreographed + compensations)
```

Keep synchronous call chains shallow (≤ 2–3 hops). Every synchronous hop multiplies tail latency and reduces combined availability (`0.999^5 = 0.995`).

### Step 2: Choose the Right Broker Pattern (Kafka vs. RabbitMQ)

| Need | Apache Kafka | RabbitMQ |
|---|---|---|
| High-throughput event log, replay, multiple independent consumer groups | **Best fit** (append-only partitioned log) | Not designed for long-term replay |
| Complex routing (topic/headers/fanout), per-message TTL, task/work queues | Awkward without extra layers | **Best fit** (exchanges, bindings, DLX) |
| Strict ordering | Per partition key (`orderId`, `tenantId`) | Single active consumer / single queue |
| Scaling consumers | 1 active consumer per partition per group | Competing consumers with `prefetch` QoS |

### Step 3: Design Event Contracts and Schema Evolution

Events are public APIs governed by Hyrum's Law (see `api-and-interface-design`). Every event carries a versioned envelope with metadata needed for tracing, idempotency, and routing:

```typescript
// TypeScript: Canonical CloudEvents-inspired event envelope
export interface EventEnvelope<TPayload> {
  eventId: string;        // Globally unique UUID for consumer deduplication
  eventType: string;      // e.g. "orders.order.placed.v1"
  schemaVersion: number;  // Explicit integer version
  occurredAt: string;     // ISO-8601 UTC timestamp
  correlationId: string;  // End-to-end request correlation
  traceparent?: string;   // W3C Trace Context propagated across broker headers
  aggregateId: string;    // Partition / ordering key (e.g. orderId)
  payload: TPayload;
}
```

**Schema evolution rules (Avro / Protobuf / JSON Schema with Schema Registry):**
- Enforce **BACKWARD** (or **FULL**) compatibility in CI and Schema Registry before deploying producers.
- New fields must be optional or carry defaults; never rename, retype, or remove an active field in place.
- Deploy consumers that tolerate both old and new fields **before** producers emit breaking schema versions.

### Step 4: Configure Reliable Production and Consumption

Never dual-write directly to a database and a broker inside one request handler — if the process crashes between the DB commit and the broker publish, the event is lost forever. Pair state updates with the **Transactional Outbox** pattern (see `background-jobs-and-workers`).

**Kafka essentials:**
- **Producer:** Enable idempotent delivery (`enable.idempotence=true`, `acks=all`), set deterministic partition keys (`aggregateId`) whenever ordering matters, and propagate W3C `traceparent` in record headers.
- **Consumer:** Disable auto-commit (`enable.auto.commit=false`), commit offsets **only after** durable side effects succeed, handle at-least-once duplicates via an Inbox table, and route unrecoverable deserialization/poison errors to a Dead-Letter Topic (DLT) after bounded retries so one bad message never blocks a partition.

**RabbitMQ essentials:**
- **Producer:** Enable Publisher Confirms, declare `durable` exchanges/queues, and publish with `persistent` delivery mode (`deliveryMode: 2`).
- **Consumer:** Set `prefetch` (QoS) explicitly (e.g. `10–50`) to prevent unbounded memory growth, use manual `ack`, and on permanent errors `nack(requeue=false)` into a Dead-Letter Exchange (DLX) rather than infinite requeue loops.

Worked implementations across Java (Spring Kafka), Go, JavaScript (`amqplib`), and C# live in [references/messaging-patterns.md](references/messaging-patterns.md).

### Step 5: Coordinate Multi-Service Transactions with Sagas

Avoid two-phase commit (2PC) across microservices. Model multi-service workflows as **Sagas** where every forward step has an explicit idempotent **compensating action**:

```
OrderService          PaymentService         InventoryService
  CreateOrder (Pending)
      ──→ ReservePayment ──→ Capture OK
                                 ──→ ReserveStock ──→ OutOfStock!
      ◄── CancelOrder ◄── RefundPayment (compensate) ◄──
```

- **Choreography** (services react to events): best for 2–3 decoupled steps with simple flows.
- **Orchestration** (explicit state machine / Temporal / MassTransit Saga): best for 4+ steps, branching, timeouts, and clear auditability.

Every step and every compensating action must be **idempotent** and safe under retries and out-of-order arrivals.

### Step 6: Protect Every Hop with Resilience Controls

Every outbound HTTP, gRPC, or broker call must declare explicit budgets and failure isolation:

1. **Timeouts first:** Never make an outbound call without a connect + request deadline shorter than the caller's deadline.
2. **Bounded retries with exponential backoff + full jitter:** Retry *only* transient failures (`429`, `503`, network resets) on **idempotent** operations; never retry `400`/`401`/`403`/`422` or non-idempotent writes without an idempotency key.
3. **Circuit breaker:** Trip open when failure rate or slow-call rate breaches threshold so failing downstream services get breathing room instead of retry storms.
4. **Bulkhead isolation:** Partition thread pools, semaphores, or connection pools per downstream dependency so one slow vendor cannot exhaust threads for healthy endpoints.

Worked Polly (C#), Resilience4j (Java), and Go/Node patterns live in [references/messaging-patterns.md](references/messaging-patterns.md).

## See Also

- Worked Kafka, RabbitMQ, and Resilience code patterns (C#, Java, Go, TS, JS): [references/messaging-patterns.md](references/messaging-patterns.md)
- Pre-production messaging and resilience gate: `references/shared/messaging-and-resilience-checklist.md`
- Transactional Outbox, Idempotent Inbox, and durable worker loops: `background-jobs-and-workers`
- Distributed tracing, lag alerts, and runbooks: `observability-and-instrumentation`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "We'll just read directly from the other service's database table" | Shared databases turn microservices into a distributed monolith — any schema migration breaks hidden readers. Expose an API or publish events. |
| "Kafka/RabbitMQ guarantees exactly-once delivery" | Brokers do not share a transaction with your database or external APIs. Always build idempotent consumers and transactional outbox publishing. |
| "Auto-commit offsets are simpler in Kafka" | Auto-commit marks messages committed before processing finishes; a crash silently drops data. Commit offsets manually after durable completion. |
| "Just requeue failed RabbitMQ messages (`requeue=true`)" | A poison message loops at CPU speed, burning workers and blocking healthy messages. Route to bounded retry queues and a DLX. |
| "Retries fix flaky downstream calls" | Unbounded retries without jitter or circuit breakers trigger retry storms that turn a blip into a total outage. |
| "Let's split into 10 microservices on day one" | Premature distribution adds network latency, schema versioning, and operational overhead. Start modular; extract when boundaries and scale demand it. |

## Red Flags

- Two services reading or writing the same database tables directly
- Publishing broker events directly inside a controller right after `db.Commit()` with no transactional outbox
- Kafka consumers running with `enable.auto.commit=true` or ignoring poison-pill deserialization errors
- RabbitMQ consumers running with unlimited `prefetch=0` or `nack(requeue=true)` infinite loops
- Event payloads lacking `eventId`, `schemaVersion`, or correlation/trace headers
- Synchronous HTTP/gRPC calls with no timeout, unbounded retries, or no circuit breaker
- Deep synchronous call chains (> 3 services) where one slow leaf stalls the gateway
- Sagas missing idempotent compensating actions or stuck-state timeout handling

## Verification

Before shipping a microservice or event-driven integration:

- [ ] Each service owns its own database schema; zero cross-service table reads/writes
- [ ] Event schemas include `eventId`, version, `aggregateId`, and trace/correlation headers, and pass compatibility checks
- [ ] Producers use transactional outbox (no DB + broker dual-write) and acks/publisher confirms
- [ ] Consumers commit/ack manually only after durable processing, deduplicate via Inbox/idempotency store, and route poison messages to DLQ/DLT
- [ ] RabbitMQ queues set explicit `prefetch` limits; Kafka topics use deterministic partition keys where ordering matters
- [ ] Multi-service workflows define idempotent compensating actions and timeout reconciliation
- [ ] Every outbound call enforces explicit timeouts, bounded jittered retries (idempotent only), circuit breaker, and bulkhead limits
- [ ] Consumer lag, DLQ depth, and circuit-breaker state transitions emit metrics and alerts (see `observability-and-instrumentation`)
