---
name: observability-and-instrumentation
description: Instruments backend services so production behavior is visible and diagnosable. Use when adding logging, metrics, tracing, or alerting. Use when shipping any backend feature that runs in production and you need evidence it works. Use when production issues are reported but you can't tell what happened from the available data.
---

# Observability and Instrumentation

## Overview

Code you can't observe is code you can't operate. Observability is the ability to answer "what is the system doing and why?" from the outside, using the telemetry the code emits. Instrumentation is not a post-launch add-on — it's written alongside the feature, the same way tests are. If a feature ships without telemetry, the first production bug becomes archaeology instead of a query.

## When to Use

- Building any backend service, endpoint, worker, or scheduled job that will run in production
- Adding a new external integration, retry loop, queue consumer, or cache layer
- A production incident took too long to diagnose ("we couldn't tell what happened")
- Setting up or reviewing alerting rules and runbooks
- Reviewing a PR that adds I/O, retries, queues, or cross-service calls

**NOT for:**
- Diagnosing a failure happening right now — use `debugging-and-error-recovery` (observability is what makes that skill fast next time)
- Profiling and optimizing measured slowness — use `performance-optimization`
- Launch-day monitoring checklists and rollback triggers — see `shipping-and-launch`

## Process

### 1. Define "working" before instrumenting

Telemetry without a question is noise. Before adding any instrumentation, write down 2–4 questions an on-call engineer will ask about this feature:

```
FEATURE: checkout payment retry
QUESTIONS ON-CALL WILL ASK:
1. What fraction of payments succeed on first attempt vs after retry?
2. When a payment fails permanently, why? (provider error? timeout? validation?)
3. Is the payment provider slower than usual?
→ Every signal below must help answer one of these.
```

### 2. Pick the right signal for each question

| Signal | Answers | Cost profile | Example |
|---|---|---|---|
| **Structured log** | "What happened in this specific case?" | Per-event; grows with traffic | `payment_failed` with provider error code |
| **Metric** | "How often / how fast, in aggregate?" | Fixed per series; cheap to query | p99 latency of provider calls |
| **Trace** | "Where did time go across services?" | Per-request; usually sampled | One slow checkout, broken down by hop |

Rule of thumb: metrics tell you **that** something is wrong, traces tell you **where**, logs tell you **why**.

### 3. Structured logging

Log events, not prose. Every log line is a JSON object with a stable event name and machine-readable fields:

```go
// Go (log/slog): stable event name + structured key-value fields
// BAD:  log.Printf("Payment %s failed for user %s after %d retries", id, userID, n)
// GOOD:
slog.WarnContext(ctx, "payment_failed",
	"payment_id", paymentID,
	"provider", "stripe",
	"error_code", errCode,
	"attempt", attempt,
)
```

**Log levels — use them consistently:**

| Level | Meaning | On-call action |
|---|---|---|
| `error` | Invariant broken; someone may need to act | Investigate |
| `warn` | Degraded but handled (retry succeeded, fallback used) | Watch for trends |
| `info` | Significant business event (order placed, job finished) | None |
| `debug` | Diagnostic detail | Off in production by default |

**Correlation IDs are mandatory.** Generate (or accept) a request ID at the system boundary and attach it to every log line, span, and outbound call:

```javascript
// Node.js / Express: child logger per request, ID propagated downstream
import crypto from 'node:crypto';

export function requestContextMiddleware(logger) {
  return (req, res, next) => {
    req.id = req.headers['x-request-id'] || crypto.randomUUID();
    req.log = logger.child({ requestId: req.id });
    res.setHeader('x-request-id', req.id);
    next();
  };
}
```

**When several entry points write to one log, name the entry point.** A correlation ID identifies a run; it does not say which code path started it (scheduler, replay endpoint, or CLI). Stamp `entryPoint` where the run starts, next to the correlation ID, and propagate both across HTTP headers and queue metadata:

```csharp
// C# (Microsoft.Extensions.Logging): stamp entryPoint + requestId in a single scope
// Use `entryPoint`, not `source` — ECS reserves `source.*` for network fields.
public IDisposable? BeginRunScope(ILogger logger, string entryPoint, string runId) =>
    logger.BeginScope(new Dictionary<string, object>
    {
        ["entryPoint"] = entryPoint, // "scheduler" | "replay_endpoint" | "cli"
        ["requestId"] = runId,
    });
```

**Never log secrets, tokens, passwords, or full PII.** This is a hard rule from `security-and-hardening` — telemetry pipelines are a classic data-leak path. Allowlist fields; never dump full request bodies or `Authorization` headers.

### 4. Metrics

For request-driven services, instrument **RED** on every endpoint and external dependency: **R**ate, **E**rrors, **D**uration (histogram, never average). For resources (queues, thread/DB pools, hosts), use **USE**: **U**tilization, **S**aturation, **E**rrors.

```java
// Java (Micrometer / OpenTelemetry): RED latency histogram with bounded tags
Timer.builder("http.server.request.duration")
    .description("HTTP request duration")
    .publishPercentileHistogram()
    .tag("method", method)
    .tag("route", routeTemplate)     // "/api/tasks/{id}", never raw "/api/tasks/9482"
    .tag("status_class", statusClass) // "2xx", "4xx", "5xx"
    .register(meterRegistry)
    .record(durationNanos, TimeUnit.NANOSECONDS);
```

**Cardinality is the failure mode.** Every unique label combination creates a separate time series. Labels must come from small, fixed sets:

```
OK as label:    route="/api/tasks/:id"   status_class="5xx"   provider="stripe"
NEVER a label:  user_id, email, request_id, full URL, error message text
```

Track percentiles (p50/p95/p99 via histograms), never bare averages — an average hides the 1% of requests timing out.

### 5. Distributed tracing

Use OpenTelemetry — it's vendor-neutral, and auto-instrumentation covers HTTP, gRPC, SQL, and message brokers across .NET, JVM, Go, and Node.js with minimal code:

```typescript
// TypeScript (tracing.ts) — initialize before importing application modules
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';

const sdk = new NodeSDK({
  serviceName: 'checkout-service',
  instrumentations: [getNodeAutoInstrumentations()],
});
sdk.start();
```

Add manual spans only around meaningful internal work (e.g., `applyDiscounts`, `chargeProvider`). Propagate W3C `traceparent`/`tracestate` across every outbound HTTP/gRPC call and queue message header so traces do not break at async boundaries. Sample head-based at a low default rate; keep 100% of error traces when tail sampling is available.

### 6. Alerting

Alert on **symptoms consumers feel**, not causes:

```
SYMPTOM (page-worthy):           CAUSE (dashboard, not a page):
error rate > 1% for 5 min        CPU at 85%
p99 latency > 2s                 one pod restarted
queue age > 10 min               disk at 70%
```

Rules for every alert:
1. **Actionable.** If the response is "ignore it, it self-heals", delete the alert.
2. **Links to a runbook** stored in `docs/runbooks/` named after the alert.
3. **Justified threshold & duration** tied to an SLO or historical baseline.
4. **Two severities only:** **page** (user-facing, act now) and **ticket** (degradation, act this week).

**Minimum viable runbook (three lines):**

```markdown
# Runbook: High Error Rate on /api/tasks
**Means:** DB connection pool likely exhausted, or a bad deploy.
**First check:** `SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend';`
  — if count > pool limit, see Step 2. (Swap in the equivalent for your database.)
**Escalate to:** #db-oncall or engineering on-call rotation.
```

Update runbooks as part of closing every incident in which they were used.

### 7. Verify the telemetry itself

Instrumentation is code; it can be wrong. Before calling the work done, trigger the paths in staging and inspect the real output:

- Force an error → locate it in logs by `requestId`, confirm valid structured JSON fields
- Send test traffic → confirm metric series appear with bounded labels and sane values
- Trace one request end-to-end across service and queue boundaries → zero broken spans
- Test-fire each new alert once → confirm routing and runbook link

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "I'll add logging after it works" | "After" becomes "after the first outage." Instrument as you build. |
| "More logs = more observability" | Unstructured noise slows triage. Three queryable structured events beat three hundred prose lines. |
| "printf / console.log is fine for now" | Unstructured text can't be filtered, correlated, or alerted on reliably. |
| "We can just look at dashboards when something breaks" | Dashboards built without on-call questions show everything except the answer. |
| "Alert on everything important, we'll tune later" | Alert fatigue guarantees missed real pages. |
| "User ID as a metric label makes debugging easier" | It blows up time-series cardinality. High-cardinality lookups belong in logs and traces. |
| "Tracing is overkill for two services" | Even one service + one DB + one queue already has cross-hop latency questions logs can't answer. |

## Red Flags

- A PR adding retries, queues, or external HTTP/gRPC calls with zero new telemetry
- Log lines built via string interpolation instead of structured fields
- Missing correlation/request ID propagation across outbound calls or queue messages
- Multiple entry points writing to one log stream with no `entryPoint` field
- Metrics labeled with user IDs, tenant IDs, raw URLs, or error strings (cardinality bomb)
- Latency tracked as an average without percentiles
- Alerts on causes (CPU, memory) paging humans while error rate/latency go unmonitored
- Secrets, bearer tokens, or full request payloads appearing in logs or span attributes

## Verification

After instrumenting a feature, confirm:

- [ ] On-call questions are written down and every signal maps to one
- [ ] All logs are structured JSON with stable event names and a correlation ID on every line
- [ ] Multi-entry-point streams stamp and propagate `entryPoint` alongside the correlation ID
- [ ] No secrets, tokens, or unredacted PII appear in logs or spans (spot-checked)
- [ ] RED metrics exist for every new endpoint and dependency with bounded label sets
- [ ] Latency is recorded as a histogram with queryable p95/p99
- [ ] A single request traces end-to-end across services and queues with no broken spans
- [ ] Every new alert is symptom-based, links to a runbook, and was test-fired once
- [ ] An induced failure in staging was diagnosed via telemetry alone

For the at-a-glance checklist and pre-launch instrumentation gate, see `references/shared/observability-checklist.md`.
