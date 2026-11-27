---
description: Run a backend performance audit via the backend-performance-auditor persona
disable-model-invocation: true
---

`/perf` targets backend services, APIs, database queries, and workers.

## Determine the mode

**Deep mode** — activate when any of these artifacts is provided:
- A load test summary (`k6 --summary-export`, `vegeta report -type=json`, `wrk`, or JMeter results)
- Database query plans (`EXPLAIN (ANALYZE, BUFFERS)`) or `pg_stat_statements` output
- A runtime CPU or heap profile (`go tool pprof`, JVM JFR / `async-profiler`, .NET `dotnet-trace` / `dotnet-counters`, Node `--cpu-prof` / `--heap-prof`)
- Distributed trace exports or APM/Prometheus latency & pool-saturation metrics

**Quick mode** — default when no artifacts are available. The agent scans source code, SQL queries, and pool/cache configs for structural anti-patterns and tags every finding as `potential impact`.

## Run the audit

Delegate to the `agent-skills-backend:backend-performance-auditor` custom agent. Pass it explicitly:

- The files, endpoints, queries, or diff under review
- Any profiling, load-test, or `EXPLAIN ANALYZE` artifact paths or excerpts
- The service stack (C#/.NET, Java/Spring, Go, Node.js/TypeScript/JavaScript) and target SLOs if known
- A note on expected mode (Quick or Deep)

The agent returns a scorecard (populated only with sourced measurements), ranked findings, positive observations, and proactive recommendations.

## Output

Return the full audit report to the user. No synthesis or merge step is needed — this is a single-persona command.
