---
name: shipping-and-launch
description: Prepares backend production launches. Use when preparing to deploy a backend service or API to production, or when asking what needs to be in place before shipping. Use when you need a pre-launch checklist, when setting up monitoring, when planning a staged canary rollout, or when you need a rollback strategy.
---

# Shipping and Launch

## Overview

Ship backend services with confidence. The goal is not just to deploy — it's to deploy safely, with backward-compatible migrations, observability in place, a tested rollback plan ready, and clear rollout thresholds. Every launch should be reversible, observable, and incremental.

## When to Use

- Deploying a new backend service, API endpoint, or background worker to production
- Rolling out a database migration, schema change, or infrastructure change
- Releasing a high-risk business logic change (billing, auth, permissions, data pipelines)
- Promoting a canary release across traffic stages

## The Pre-Launch Checklist

### Code Quality

- [ ] All tests pass (unit, API integration, DB/Testcontainers, contract tests)
- [ ] Build/compiler succeeds with zero warnings
- [ ] Lint, static analysis, and formatting pass
- [ ] Code reviewed and approved
- [ ] No unresolved `TODO` stubs or debug print statements left in production code
- [ ] Error handling covers timeouts, retries, partial failures, and graceful shutdown (`SIGTERM`)

### Security

- [ ] No secrets in source code, config files, or git history
- [ ] Native dependency audit (`dotnet list --vulnerable`, `govulncheck`, `osv-scanner`, `npm audit`) shows no unmitigated reachable critical/high CVEs
- [ ] Boundary schema validation active on all external endpoints and queue consumers
- [ ] Authentication and object/function-level authorization enforced and tested
- [ ] Hardened security headers and explicit CORS allowlist configured
- [ ] Shared-store rate limiting active on auth and public endpoints

### Performance & Data Safety

- [ ] No N+1 queries or unbounded list fetches on critical paths
- [ ] Query plans (`EXPLAIN ANALYZE`) verified for new or modified queries and indexes
- [ ] Connection pool sizes (`instances × max`) fit safely within database `max_connections`
- [ ] Database migrations are backward-compatible (expand/contract) and have a tested rollback path
- [ ] Caching keys include tenant/viewer dimensions with bounded memory and stampede protection
- [ ] Load/smoke test confirms p95/p99 latency and error rate meet SLOs

### Infrastructure & Operations

- [ ] Environment variables and secrets provisioned in target secret manager
- [ ] Separate `/health/live` (liveness) and `/health/ready` (readiness) probes verified
- [ ] TLS certificates, DNS, and ingress/gateway timeouts configured
- [ ] Structured logging, RED/USE metrics, OpenTelemetry tracing, and symptom-based alerts live
- [ ] Runbooks exist for new alerts and on-call knows where to find them
- [ ] Graceful shutdown drains in-flight requests and closes DB/queue connections cleanly

### Documentation

- [ ] OpenAPI / `.proto` / GraphQL contract updated and published
- [ ] README and deployment/env docs updated
- [ ] ADRs written for major architectural choices
- [ ] Changelog updated for consumer-visible changes

## Feature Flag Strategy

Ship risky backend behavior behind server-side feature flags to decouple deployment from release:

```java
// Java: Server-side feature flag gating new billing engine
if (featureFlags.isEnabled("new-billing-engine", tenantId)) {
    return newBillingEngine.calculateInvoice(order);
}
return legacyBillingEngine.calculateInvoice(order);
```

**Feature flag lifecycle:**
1. **DEPLOY with flag OFF** — code runs in production inactive
2. **ENABLE internally / staging** — verify telemetry and outputs
3. **CANARY (5% → 25% → 50%)** — compare error rate and latency against baseline
4. **FULL ROLLOUT (100%)** — monitor stability
5. **CLEAN UP** — remove flag and retired code path within 2 weeks

Rules: assign an owner and expiry date per flag, never nest flags deeply, and test both ON and OFF states in CI.

## Staged Rollout

### The Rollout Sequence

```
1. DEPLOY to staging
   └── Apply migrations, run integration + contract + smoke tests

2. DEPLOY to production (flag OFF or 0% traffic)
   └── Verify readiness probe returns 200 and zero startup errors

3. CANARY rollout (5% of traffic or internal tenants)
   └── Compare error rate, p95/p99 latency, DB CPU, and pool usage vs. baseline
   └── Hold at least 15–60 minutes (or 24h for high-risk migrations)

4. GRADUAL ramp (25% → 50% → 100%)
   └── Check thresholds at every step; keep instant rollback ready

5. FULL rollout & bake
   └── Monitor dashboards, error budget burn, and clean up temporary flags
```

### Rollout Decision Thresholds

| Metric | Advance (green) | Hold and investigate (yellow) | Roll back (red) |
|--------|-----------------|-------------------------------|-----------------|
| 5xx error rate | Within 10% of baseline | 10–100% above baseline | > 2× baseline |
| P95 / P99 latency | Within 20% of baseline | 20–50% above baseline | > 50% above baseline |
| DB pool wait / saturation | Normal (< 70% pool used) | 70–85% sustained | > 85% or acquire timeouts |
| Queue lag / DLQ messages | Stable | Growing slowly | Rapid growth or poison messages |

### When to Roll Back Immediately

- 5xx error rate exceeds 2× baseline or SLO burn rate spikes
- P95/P99 latency jumps > 50% or DB connection pool saturates
- Data corruption, duplicate charges, or authorization bypass detected
- Memory leak or crash-looping containers (`CrashLoopBackOff` / OOMKilled)

## Monitoring and Error Handling

```
Application metrics (RED):          Infrastructure metrics (USE):
├── Request rate by route           ├── CPU, memory, GC pause time
├── 4xx / 5xx error rate            ├── DB connection pool active / wait
├── Latency p50 / p95 / p99         ├── DB CPU, IOPS, lock waits, replication lag
└── Downstream dependency errors    └── Queue depth, consumer lag, DLQ count
```

Ensure unhandled errors are captured with request context while returning generic safe responses:

```typescript
// TypeScript (Express/Fastify global error middleware)
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  req.log.error({ err, route: req.route?.path, method: req.method }, 'unhandled_request_error');
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  });
});
```

### Post-Launch Verification (First Hour)

1. Confirm `/health/ready` and `/health/live` return `200` across all replicas
2. Verify structured logs flow with correlation IDs and zero new unhandled exception types
3. Verify p95/p99 latency, DB query times, and connection pool headroom
4. Smoke-test critical API endpoints against production (read + safe synthetic write)
5. Confirm rollback command/pipeline is ready if thresholds breach

## Error Budget Release Gate

Use your service's SLO error budget as an objective release gate:

```
Budget remaining > 20%  →  Ship normally; monitor closely
Budget remaining 0–20%  →  Low-risk changes and reliability fixes only
Budget exhausted        →  Freeze feature launches; focus on reliability
Budget resets           →  Resume normal cadence with fixes baked in
```

## Rollback Strategy

Document the rollback plan before deploying:

```markdown
## Rollback Plan for [Service / Release]

### Trigger Conditions
- 5xx error rate > 2x baseline for 5 minutes
- P95 latency > [X]ms or DB pool saturation > 85%
- Data integrity or security defect observed

### Rollback Steps
1. Disable feature flag `<flag-name>` (takes < 1 min)
   OR
2. Revert deployment to previous immutable image tag `<registry/service@sha256:...>`
3. Verify `/health/ready`, error rate, and latency return to baseline
4. Notify team channel and open incident follow-up

### Database Considerations
- Migration `<version>` is additive/backward-compatible; old code runs safely against current schema
- Down migration verified at: `<runbook or command>`

### Recovery Time Objectives
- Feature flag toggle: < 1 minute
- Container / deployment rollback: < 5 minutes
- Schema rollback (if required): < 15 minutes
```

## See Also

- Standing Definition of Done: `references/shared/definition-of-done.md`
- Backend security pre-launch checks: `references/shared/security-checklist.md`
- Backend performance checklist: `references/shared/performance-checklist.md`
- Observability, alerting, and runbooks: `observability-and-instrumentation`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "It works in staging, it'll work in production" | Production has real data volume, skew, concurrency, and noisy neighbors. Always monitor after deploy. |
| "We don't need feature flags for this" | A 30-second kill switch beats an emergency redeploy during an outage. |
| "Monitoring can wait until after launch" | Launching blind means users discover your outage before your team does. |
| "Rolling back is admitting failure" | Rolling back protects users and buys calm debugging time. Leaving a broken release live is the failure. |
| "The migration is tiny, no need for backward compatibility" | During rolling deploys, old and new replicas run simultaneously. Incompatible schemas guarantee 5xx errors. |

## Red Flags

- Deploying without a written, reversible rollback plan
- Coupling a destructive schema drop/rename with application code in one deploy
- Missing readiness probes or abrupt `SIGTERM` termination dropping in-flight requests
- Zero telemetry, dashboards, or alerts configured for new endpoints or workers
- Shipping a big-bang release straight to 100% traffic with no staging or canary check
- Error budget exhausted while high-risk feature deployments continue

## Verification

Before deploying:

- [ ] Pre-launch checklist completed (code quality, security, performance, infra, docs)
- [ ] Database migrations are backward-compatible and rollback path is verified
- [ ] Feature flag configured (if applicable) and rollback plan documented
- [ ] Dashboards, alerts, and runbooks are live

After deploying:

- [ ] Readiness and liveness probes return `200` on all replicas
- [ ] 5xx error rate, p95/p99 latency, and DB pool usage stay within thresholds
- [ ] Structured logs and distributed traces are flowing cleanly
- [ ] Critical API/worker flows verified end-to-end
- [ ] Error budget policy is active and respected
