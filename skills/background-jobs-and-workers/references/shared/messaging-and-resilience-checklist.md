# Messaging and Distributed Resilience Checklist

Quick reference checklist for microservices, Kafka, RabbitMQ, transactional outbox, background workers, and distributed resilience. Use alongside `microservices-and-event-driven` and `background-jobs-and-workers`.

## Table of Contents

- [Service Boundaries](#service-boundaries)
- [Event Contracts and Schemas](#event-contracts-and-schemas)
- [Apache Kafka Checklist](#apache-kafka-checklist)
- [RabbitMQ Checklist](#rabbitmq-checklist)
- [Transactional Outbox and Idempotent Inbox](#transactional-outbox-and-idempotent-inbox)
- [Resilience and Fault Isolation](#resilience-and-fault-isolation)
- [Worker Operations and Shutdown](#worker-operations-and-shutdown)

## Service Boundaries

- [ ] Each service owns its own database schema; zero cross-service direct SQL queries or shared write tables
- [ ] Synchronous call depth stays shallow (≤ 2–3 hops); non-critical fan-out uses async messaging
- [ ] Domain events represent immutable facts (`OrderPlaced`), not internal database row dumps
- [ ] Multi-service workflows use Sagas with explicit idempotent compensating actions (no cross-service 2PC)

## Event Contracts and Schemas

- [ ] Every message envelope carries `eventId` (UUID), `eventType`, `schemaVersion`, `occurredAt`, `correlationId`, and `traceparent`
- [ ] Schema compatibility (`BACKWARD` or `FULL`) is validated in CI or Schema Registry before release
- [ ] Additive evolution only: new fields have defaults; never rename or change types of active fields in place
- [ ] Consumer deserialization validates payloads strictly at the boundary and routes malformed poison messages directly to DLQ/DLT

## Apache Kafka Checklist

- [ ] Producer sets `acks=all` and `enable.idempotence=true`
- [ ] Deterministic partition key (`aggregateId` / `tenantId`) set whenever per-entity ordering is required
- [ ] Consumer disables auto-commit (`enable.auto.commit=false`) and commits offsets only after durable completion
- [ ] Retry topics use bounded attempts with backoff; unrecoverable failures route to a monitored Dead-Letter Topic (DLT)
- [ ] Consumer group lag (`records-lag-max`) is monitored and alerted by symptom (lag age / SLO breach)

## RabbitMQ Checklist

- [ ] Exchanges and queues are declared `durable`; messages are published with persistent delivery mode (`deliveryMode: 2`)
- [ ] Publisher Confirms enabled so lost broker acks surface as publish failures
- [ ] Consumer sets explicit `prefetch` (QoS) limit (never unlimited `0`) for memory and fairness control
- [ ] Manual `ack` used; poison or permanently failing messages `nack(requeue=false)` into a Dead-Letter Exchange (DLX)
- [ ] Delayed retries use bounded retry counts / TTL queues — never tight infinite `requeue=true` loops

## Transactional Outbox and Idempotent Inbox

- [ ] State mutation and outbox row insert happen inside the **same database transaction** (zero DB + broker dual-writes)
- [ ] Outbox relay uses `SELECT ... FOR UPDATE SKIP LOCKED` (or CDC like Debezium) so multiple relay instances never fight over rows
- [ ] Consumers record processed `eventId` in an Inbox table guarded by a `UNIQUE` constraint (inside the same DB transaction as side effects when possible)
- [ ] Outbox and Inbox tables have documented retention / archival / cleanup jobs so they do not grow unboundedly

## Resilience and Fault Isolation

- [ ] Every outbound HTTP/gRPC/DB/broker call sets an explicit timeout and propagates `context.Context` / `CancellationToken`
- [ ] Retries apply **only** to transient errors on safe or idempotent operations, with exponential backoff + jitter and a hard attempt cap
- [ ] Circuit breakers protect unreliable downstream dependencies and emit state-change metrics (`closed` / `open` / `half_open`)
- [ ] Bulkheads (semaphores / isolated pools) prevent one degraded downstream dependency from exhausting shared threads/connections

## Worker Operations and Shutdown

- [ ] Scheduled/cron jobs running on multiple replicas use a distributed lease/lock (`ShedLock`, DB advisory lock, leader election) so jobs never double-fire
- [ ] Long-running jobs extend visibility/lease heartbeats and survive abrupt worker termination cleanly
- [ ] Workers trap `SIGTERM`, stop claiming new messages, finish in-flight work within a bounded grace period, and close pools cleanly
- [ ] DLQ/DLT inspection and safe replay runbooks exist and are tested before launch
