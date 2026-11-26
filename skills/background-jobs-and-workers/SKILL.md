---
name: background-jobs-and-workers
description: Implements transactional outbox relays, idempotent inbox consumers, durable background job queues, and scheduled worker services. Use when building async background workers, transactional outbox or inbox tables, cron or scheduled jobs across multiple replicas, Hangfire, BullMQ, Quartz, or Go worker pools, or when offloading slow work from HTTP request handlers.
---

# Background Jobs, Workers, and Transactional Outbox

## Overview

Never run slow, retryable, or cross-service work inside an HTTP request thread or a fire-and-forget goroutine/task that vanishes on process crash. Persist intent atomically in the database first (Transactional Outbox or durable job queue), process asynchronously with bounded concurrency and idempotent workers, guard multi-replica cron jobs with distributed leases, and drain in-flight jobs cleanly on `SIGTERM`.

## When to Use

- Publishing domain events or triggering webhooks reliably after a database write (**Transactional Outbox**)
- Deduplicating at-least-once deliveries on the receiving side (**Idempotent Inbox**)
- Offloading slow work (PDF generation, billing runs, emails, bulk imports, report exports) from HTTP/gRPC handlers
- Running recurring scheduled/cron jobs in a horizontally scaled deployment (multiple pods/instances)
- Designing worker pools with backpressure, bounded retries, heartbeats, DLQ replay, and graceful shutdown

**When NOT to use:**
- For Kafka/RabbitMQ broker topology, sagas, and inter-service circuit breakers, use `microservices-and-event-driven`.
- For code-first entity modeling and schema migrations, use `database-and-code-first-migrations`.

## Process

### Step 1: Eliminate Dual Writes with the Transactional Outbox

Writing to PostgreSQL and then calling Kafka, RabbitMQ, or a webhook API in the same handler is a **dual-write bug**: a crash or network timeout between the two leaves the database updated with no event published (or vice versa).

```
Single ACID DB Transaction:
  1. INSERT / UPDATE business entity (e.g. orders)
  2. INSERT event row into outbox_messages (id, aggregate_id, event_type, payload, traceparent)
  3. COMMIT

Separate Relay Worker (or Debezium CDC):
  1. SELECT ... FROM outbox_messages WHERE published_at IS NULL
     ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED
  2. Publish to broker / external target (with eventId header)
  3. UPDATE outbox_messages SET published_at = NOW()
```

- **Polling relay (`FOR UPDATE SKIP LOCKED`):** Simple, zero extra infrastructure, works across multiple relay replicas without row lock contention. Best default up to moderate throughput.
- **Log-based CDC (Debezium):** Tails DB write-ahead log (WAL) for high throughput and sub-second latency without polling load on the primary database.
- **Retention:** Partition or periodically prune published outbox rows (e.g. retain 7–14 days for audit/replay, then drop partitions or batch-delete).

### Step 2: Guarantee Idempotent Consumption (Inbox Pattern)

Outbox relays guarantee **at-least-once** delivery — a relay can publish an event and crash before updating `published_at`. Consumers must tolerate duplicates cleanly:

```sql
CREATE TABLE inbox_messages (
    message_id    UUID        NOT NULL,
    consumer_name TEXT        NOT NULL,
    processed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, consumer_name)
);
```

Insert into `inbox_messages` inside the **same database transaction** as the business state update. On unique constraint violation, acknowledge the message as already processed without re-executing side effects.

### Step 3: Choose Durable Job Execution Over Fire-and-Forget

Never spawn an untracked `Task.Run`, `go func()`, `CompletableFuture.runAsync`, or unawaited Promise in an HTTP handler for work that must survive a pod restart.

| Workload | Recommended Mechanism |
|---|---|
| Domain state change → broker event | Transactional Outbox + polling relay or CDC |
| Delayed / retryable app tasks (emails, exports, webhooks) | Durable job queue (Hangfire / River / Asynq / BullMQ / Postgres-backed queue) |
| Recurring cron / batch schedules across N replicas | Distributed lock/lease (`ShedLock`, Postgres advisory lock, leader election, Kubernetes CronJob with `concurrencyPolicy: Forbid`) |
| Large streaming fan-out inside a worker | Bounded worker pool (semaphore / channel buffer) with backpressure |

### Step 4: Guard Scheduled Jobs Against Multi-Replica Double Execution

When 4 replicas of a service run `@Scheduled`, `IHostedService`, or `cron`, every tick executes 4 times unless coordinated:

- Wrap every recurring job with a **distributed lease/lock** carrying both `lockAtMostFor` (prevents permanent deadlock if the holder crashes) and `lockAtLeastFor` (prevents clock skew re-runs across fast ticks).
- Make the job's unit of work idempotent by design (keyed by logical window, e.g. `billing-run:2026-11-01`), so even a lock expiry never produces duplicate charges.

### Step 5: Handle Retries, Poison Messages, Concurrency, and Shutdown

1. **Classify errors explicitly:** Retry transient errors (network timeouts, `429`, `503`, DB serialization errors) with exponential backoff + jitter up to a bounded attempt cap. Move permanent errors (malformed JSON, schema mismatch, missing tenant) straight to the Dead-Letter Queue / `failed` state.
2. **Enforce visibility timeouts and heartbeats:** Set lease/visibility timeouts longer than p99 job duration, or extend heartbeats periodically for long jobs so another worker does not steal an actively running task.
3. **Cap worker concurrency:** Match concurrency to downstream DB connection pools and CPU cores (never unbounded goroutines/tasks).
4. **Propagate trace context and `entryPoint`:** Stamp `traceparent`, `requestId`, and `entryPoint` (`outbox_relay`, `scheduler`, `replay_cli`) when enqueuing so logs and traces stay linked (see `observability-and-instrumentation`).
5. **Drain gracefully on `SIGTERM`:** Stop claiming new jobs immediately, wait for in-flight jobs up to the container termination grace period, release locks cleanly, and close DB/broker connections.

Worked implementations across C# (EF Core Outbox + `BackgroundService`), Go (`FOR UPDATE SKIP LOCKED` relay + worker pool), Java (Spring `@Scheduled` + ShedLock), and TypeScript/JavaScript (BullMQ worker) live in [references/outbox-and-worker-patterns.md](references/outbox-and-worker-patterns.md).

## See Also

- Worked Transactional Outbox, Inbox, Scheduler, and Worker code samples (C#, Java, Go, TS, JS): [references/outbox-and-worker-patterns.md](references/outbox-and-worker-patterns.md)
- Messaging, Outbox, and Worker operations checklist: `references/shared/messaging-and-resilience-checklist.md`
- Kafka, RabbitMQ, Sagas, and Circuit Breakers: `microservices-and-event-driven`
- Code-first migrations for outbox/inbox tables: `database-and-code-first-migrations`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "Just run `Task.Run` / `go func()` after responding to the HTTP client" | When the pod scales down, deploys, or crashes, in-memory tasks disappear silently with zero retry or audit trail. Persist jobs durably. |
| "We commit to Postgres and immediately call `publish()` — crashes there are rare" | Rare crashes still happen during every deploy, network blip, or broker failover, silently corrupting downstream state. Use a transactional outbox. |
| "We only run 1 replica right now, so cron doesn't need a lock" | The moment autoscaling or a rolling deploy spins up replica #2, your billing or email cron fires twice simultaneously. Add a distributed lease now. |
| "Let the job retry forever until it succeeds" | Poison pills burn CPU/memory forever and starve healthy jobs. Cap attempts and route permanently failed jobs to a monitored DLQ with a replay tool. |
| "We don't need to clean up the outbox table" | Unbounded outbox/inbox tables bloat indexes and degrade every query on the database. Schedule retention cleanup from day one. |

## Red Flags

- Fire-and-forget background goroutines, `Task.Run`, or unawaited promises inside HTTP handlers for durable business work
- Publishing to Kafka/RabbitMQ or calling external webhooks directly after a DB commit without an outbox
- Outbox polling queries running `SELECT ...` without `FOR UPDATE SKIP LOCKED` across multiple relay replicas
- Multi-replica cron/scheduled jobs with no distributed lock (`ShedLock`, lease table, or leader election)
- Consumers or workers without an Inbox / idempotency guard against redeliveries
- Workers with unbounded concurrency, infinite retries, or no `SIGTERM` graceful-drain handler
- Outbox or failed-job tables with no retention policy or DLQ alert/replay runbook

## Verification

Before shipping a background worker, scheduled job, or outbox relay:

- [ ] State mutation and outbox/job persistence commit atomically in the same DB transaction
- [ ] Relay queries use `FOR UPDATE SKIP LOCKED` (or CDC) and are safe under concurrent replicas
- [ ] Job handlers and consumers are idempotent (tested with duplicate message/job execution)
- [ ] Scheduled jobs enforce a distributed lease/lock with bounded expiry and idempotent window keys
- [ ] Transient vs. permanent errors are separated; retries are bounded with backoff+jitter; poison jobs land in DLQ
- [ ] Worker concurrency is explicitly capped and matches DB pool headroom
- [ ] Trace context (`traceparent`), `requestId`, and `entryPoint` propagate from producer to worker logs/traces
- [ ] Graceful `SIGTERM` shutdown drains in-flight jobs cleanly within termination grace period
- [ ] Queue depth, job age, failure rate, and DLQ count emit metrics and symptom-based alerts
