# Agent Skills Backend

**Production-grade backend engineering skills for AI coding agents — tailored for C#, Java, Go, TypeScript, and JavaScript.**

Adapted from [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) and expanded specifically for backend engineering: **system design & scaling** (capacity estimation, L4/L7 load balancers, CDN, distributed rate limiters, Snowflake IDs, consistent hashing), **Redis & distributed caching** (penetration/breakdown/avalanche defenses, distributed locks & fencing tokens), **polyglot storage, sharding, NoSQL & Time-Series** (PostgreSQL partitioning, read replicas, DynamoDB/Cassandra/TimescaleDB), REST/gRPC APIs, **microservices & event-driven messaging** (Kafka, RabbitMQ, Sagas, resilience), **transactional outbox & background workers**, **code-first database migrations** (EF Core, JPA/Flyway, Prisma/Drizzle, Go), **SonarQube / duplication / complexity gates**, security, observability, performance profiling, CI/CD, and zero-downtime operations across **C#, Java, Go, TypeScript, and JavaScript**.

```
  DEFINE          PLAN           BUILD          VERIFY         REVIEW          SHIP
 ┌──────┐      ┌──────┐      ┌──────┐      ┌──────┐      ┌──────┐      ┌──────┐
 │ Idea │ ───▶ │ Spec │ ───▶ │ Code │ ───▶ │ Test │ ───▶ │  QA  │ ───▶ │  Go  │
 │Refine│      │  PRD │      │ Impl │      │Debug │      │ Gate │      │ Live │
 └──────┘      └──────┘      └──────┘      └──────┘      └──────┘      └──────┘
  /spec          /plan          /build        /test         /review       /ship
```

---

## Commands

10 slash commands that map to the backend development lifecycle. Each one activates the right skills or specialist persona automatically.

| What you're doing | Command | Key principle |
|-------------------|---------|---------------|
| Define what to build | `/spec` | Spec before code |
| Design for scale | `/design` | Estimate capacity first; match tier, caching, storage & sharding to real scale |
| Plan how to build it | `/plan` | Small, atomic vertical slices |
| Build incrementally | `/build` | One verified slice at a time |
| Prove it works | `/test` | Tests are proof (unit, API, DB containers) |
| Set the quality bar | `/constraints` | Decide it once, enforce it everywhere |
| Review before merge | `/review` | Five-axis review before merge |
| Audit backend performance | `/perf` | Measure before you optimize (p95/p99, SQL plans, profiles) |
| Simplify the code | `/code-simplify` | Clarity over cleverness |
| Ship to production | `/ship` | Faster is safer, always reversible |

In Claude Code these install as plugin commands. Where a built-in command has the same name (such as `/review`), use the namespaced form: `/agent-skills-backend:review`.

Want fewer manual steps once the spec exists? **`/build auto`** generates the plan and implements every task in a single approved pass — you approve the plan once, then it runs autonomously with TDD verification and per-task commits.

---

## Quick Start

**Fastest path — any agent, one command.** The open [skills CLI](https://github.com/vercel-labs/skills) installs into 70+ agents (Claude Code, Cursor, Codex, Copilot, Cline, and more):

```bash
npx skills add naimsulejmani/agent-skills-backend            # install all 29 backend skills
npx skills add naimsulejmani/agent-skills-backend --list     # browse before installing
```

Or install individual skills:

```bash
npx skills add naimsulejmani/agent-skills-backend --skill api-and-interface-design
npx skills add naimsulejmani/agent-skills-backend --skill test-driven-development
npx skills add naimsulejmani/agent-skills-backend --skill performance-optimization
```

<details>
<summary><b>Claude Code (recommended)</b></summary>

```
/plugin marketplace add naimsulejmani/agent-skills-backend
/plugin install agent-skills-backend@naimsulejmani-agent-skills-backend
```

**Local / development:**

```bash
git clone https://github.com/naimsulejmani/agent-skills-backend.git
claude --plugin-dir ./agent-skills-backend
```

</details>

<details>
<summary><b>Antigravity CLI</b></summary>

```bash
agy plugin install https://github.com/naimsulejmani/agent-skills-backend.git
```

See [docs/antigravity-setup.md](docs/antigravity-setup.md).

</details>

<details>
<summary><b>Gemini CLI</b></summary>

```bash
gemini skills install https://github.com/naimsulejmani/agent-skills-backend.git --path skills
```

See [docs/gemini-cli-setup.md](docs/gemini-cli-setup.md).

</details>

<details>
<summary><b>Codex CLI</b></summary>

```bash
codex plugin marketplace add naimsulejmani/agent-skills-backend
codex plugin add agent-skills-backend@agent-skills-backend
```

See [docs/codex-setup.md](docs/codex-setup.md).

</details>

<details>
<summary><b>GitHub Copilot CLI</b></summary>

Includes all **29 skills**, **10 slash commands** (`com.github.copilot/commands/`), and **5 custom agent personas** (`com.github.copilot/agents/`):

```bash
copilot plugin install naimsulejmani/agent-skills-backend
```

Or via marketplace:

```bash
copilot plugin marketplace add naimsulejmani/agent-skills-backend
copilot plugin install agent-skills-backend@naimsulejmani-agent-skills-backend
```

Verify with `copilot plugin list`, `copilot skill list`, and `copilot --agent agent-skills-backend:system-architect`. See [docs/copilot-cli-setup.md](docs/copilot-cli-setup.md).

</details>

<details>
<summary><b>Cursor / OpenCode / Windsurf / Copilot / Command Code</b></summary>

Skills are plain Markdown under `skills/` and work with any agent that reads instruction files:
- Cursor: [docs/cursor-setup.md](docs/cursor-setup.md)
- OpenCode: [docs/opencode-setup.md](docs/opencode-setup.md)
- GitHub Copilot: [docs/copilot-setup.md](docs/copilot-setup.md) & [docs/copilot-cli-setup.md](docs/copilot-cli-setup.md)
- Windsurf: [docs/windsurf-setup.md](docs/windsurf-setup.md)
- Command Code: [docs/commandcode-setup.md](docs/commandcode-setup.md)
- Other hosts: [docs/getting-started.md](docs/getting-started.md) & [docs/other-hosts.md](docs/other-hosts.md)

</details>

---

## Language Coverage

Code examples, tooling matrices, and guard patterns across the skills and shared references cover five core backend ecosystems:

- **C# / .NET** — ASP.NET Core, EF Core, Npgsql, xUnit, NSubstitute, `WebApplicationFactory`, `ILogger`, `dotnet-trace`
- **Java** — Spring Boot, Spring Security, Spring Data JPA, HikariCP, JUnit 5, Mockito, Testcontainers, Micrometer, JFR
- **Go** — `net/http` (`ServeMux`, `httptest`), `pgxpool`, `log/slog`, `singleflight`, `errgroup`, `testing`, `pprof`, `govulncheck`
- **TypeScript** — Node.js backend services, Zod boundary validation, OpenTelemetry `NodeSDK`, Vitest, discriminated unions
- **JavaScript** — Express/Fastify middleware, streaming NDJSON, Redis rate limiting, Supertest, `node:test`

---

## All 29 Backend Skills

The pack includes 29 skills — 28 backend lifecycle skills plus the `using-agent-skills` meta-skill.

### Meta — Discover which skill applies

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [using-agent-skills](skills/using-agent-skills/SKILL.md) | Maps incoming backend work to the right skill workflow and defines shared operating rules | Starting a session or deciding which skill applies |

### Define — Clarify what to build

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [interview-me](skills/interview-me/SKILL.md) | One-question-at-a-time interview until ~95% confidence about underlying intent | The ask is underspecified, or the user invokes "interview me" / "grill me" |
| [idea-refine](skills/idea-refine/SKILL.md) | Structured divergent/convergent thinking to turn vague ideas into concrete proposals | Exploring rough architecture or product concepts |
| [spec-driven-development](skills/spec-driven-development/SKILL.md) | Write a structured spec covering objectives, commands, layout, code style, testing, and boundaries before code | Starting a new service, endpoint, or significant change |
| [constraint-driven-development](skills/constraint-driven-development/SKILL.md) | Sets up `CONSTRAINTS.md` with backend quality gates (coverage, SonarQube Quality Gate, `< 3%` duplication, complexity `≤ 15`, SAST, SCA, OpenAPI Spectral, k6 budgets) and polyglot floor guards | No standards are written down, or agents silence checks / skip tests |

### Plan & Architecture — Break it down and design for scale

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [planning-and-task-breakdown](skills/planning-and-task-breakdown/SKILL.md) | Decompose specs into small, verifiable backend vertical slices with acceptance criteria and dependency order | You have a spec and need implementable tasks |
| [system-design-and-scaling](skills/system-design-and-scaling/SKILL.md) | Back-of-the-envelope QPS/storage/bandwidth estimation, 4-tier scaling ladder, L4/L7 load balancers, CDN, presigned uploads, atomic Redis Lua rate limiters, consistent hashing, Snowflake/UUIDv7 IDs, SPOF audits | Designing a scalable backend architecture or preparing for 10×–1000× growth |
| [redis-and-distributed-caching](skills/redis-and-distributed-caching/SKILL.md) | Redis vs. Memcached vs. L1/L2 caching, Redis data structures (`ZSET`, `HASH`, `HyperLogLog`, `Streams`, `Bloom`), penetration/breakdown/avalanche defenses, Lua-safe distributed locks & fencing tokens, Sentinel/Cluster | Designing Redis tiers, caching strategies, or distributed locks |
| [data-storage-sharding-and-nosql](skills/data-storage-sharding-and-nosql/SKILL.md) | SQL vs. NoSQL vs. Time-Series vs. Search selection, read-replica lag (read-your-own-writes), declarative partitioning, horizontal sharding & shard keys, CAP/PACELC quorum (`W+R>N`), TimescaleDB/InfluxDB rollups & retention | Choosing databases, scaling reads/writes, sharding, or designing time-series telemetry stores |

### Build — Write the code

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [incremental-implementation](skills/incremental-implementation/SKILL.md) | Thin vertical slices — implement, test, verify, commit with feature flags, safe defaults, and rollback safety | Any change touching more than one file |
| [test-driven-development](skills/test-driven-development/SKILL.md) | Red-Green-Refactor, backend test pyramid (80/15/5), Prove-It bug pattern, API & Testcontainers DB integration | Implementing logic, fixing bugs, or changing behavior |
| [context-engineering](skills/context-engineering/SKILL.md) | Curate rules files, specs, source slices, and MCP integrations for backend repositories | Starting a session, switching tasks, or when output quality drops |
| [source-driven-development](skills/source-driven-development/SKILL.md) | Ground every framework/ORM/driver decision in official documentation (.NET, Spring, Go, Node.js, RFCs) | Writing authoritative, version-accurate framework code |
| [doubt-driven-development](skills/doubt-driven-development/SKILL.md) | Adversarial fresh-context review of non-trivial decisions in-flight (CLAIM → EXTRACT → DOUBT → RECONCILE → STOP) | High-stakes, security-critical, or irreversible backend changes |
| [api-and-interface-design](skills/api-and-interface-design/SKILL.md) | Contract-first REST/gRPC/GraphQL design, Hyrum's Law, error envelopes, boundary validation, atomic idempotency keys | Designing APIs, service boundaries, or public contracts |
| [microservices-and-event-driven](skills/microservices-and-event-driven/SKILL.md) | Service/DB boundaries, Kafka (partitions, manual commits, DLT, Schema Registry), RabbitMQ (publisher confirms, prefetch QoS, DLX), Sagas, circuit breakers & bulkheads | Building microservices, event-driven messaging, or inter-service resilience |
| [background-jobs-and-workers](skills/background-jobs-and-workers/SKILL.md) | Transactional Outbox (`FOR UPDATE SKIP LOCKED` / CDC), Idempotent Inbox, durable job queues (Hangfire/BullMQ/River), distributed cron locks (ShedLock), graceful `SIGTERM` drain | Offloading async work, building relays/workers, or multi-replica scheduled jobs |
| [database-and-code-first-migrations](skills/database-and-code-first-migrations/SKILL.md) | Code-first entities & reviewed versioned migrations (EF Core, JPA/Flyway, Prisma/Drizzle, Go Atlas/Goose), explicit precision/UTC/concurrency tokens, zero-lock SQL review | Modeling schemas code-first, generating or reviewing DB migrations |

### Verify — Prove it works

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [debugging-and-error-recovery](skills/debugging-and-error-recovery/SKILL.md) | Five-step backend triage: reproduce, localize, reduce, fix, guard across API, DB, queue, and runtime layers | Tests fail, builds break, or production behavior diverges |

### Review — Quality gates before merge

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [code-review-and-quality](skills/code-review-and-quality/SKILL.md) | Five-axis review, change sizing (~100 lines), severity labels, splitting strategies | Before merging any change |
| [code-simplification](skills/code-simplification/SKILL.md) | Chesterton's Fence, Rule of 500, clarity refactors across C#, Java, Go, TypeScript, and JavaScript | Code works but is harder to read or maintain than it should be |
| [security-and-hardening](skills/security-and-hardening/SKILL.md) | Threat modeling, OWASP Top 10 & API Security, parameterized SQL, BOLA/IDOR, SSRF dial-time pinning, shared-store rate limiting, supply-chain audits | Handling untrusted input, authN/authZ, data storage, or external APIs |
| [performance-optimization](skills/performance-optimization/SKILL.md) | Measure-first backend optimization — p95/p99 latency, `EXPLAIN ANALYZE`, N+1 elimination, connection pooling, caching (`singleflight`), profiling (`pprof`/JFR/`dotnet-trace`) | Latency/throughput SLOs exist or profiling shows bottlenecks |

### Ship — Deploy with confidence

| Skill | What It Does | Use When |
|-------|-------------|----------|
| [git-workflow-and-versioning](skills/git-workflow-and-versioning/SKILL.md) | Trunk-based development, atomic commits, semantic versioning, changelogs, secret-safe pre-commit hygiene | Making any code change or cutting a release |
| [ci-cd-and-automation](skills/ci-cd-and-automation/SKILL.md) | Multi-stack backend CI gates, DB/migration CI jobs, container Trivy scans, canary rollouts, rollbacks | Setting up or modifying build and deploy pipelines |
| [deprecation-and-migration](skills/deprecation-and-migration/SKILL.md) | API sunsetting, Strangler/Adapter patterns, and zero-downtime expand/contract database schema migrations | Retiring legacy APIs or migrating production schemas |
| [documentation-and-adrs](skills/documentation-and-adrs/SKILL.md) | Architecture Decision Records, OpenAPI specs, inline docs, and git-based drift detection | Recording architectural choices or updating service docs |
| [observability-and-instrumentation](skills/observability-and-instrumentation/SKILL.md) | Structured JSON logging, correlation & entry-point propagation, RED/USE histograms, OpenTelemetry tracing, symptom-based alerts and runbooks | Instrumenting services for production operability |
| [shipping-and-launch](skills/shipping-and-launch/SKILL.md) | Backend pre-launch checklist, error budgets, staged canary rollouts, probes, and rollback plans | Preparing to deploy a service or migration to production |

---

## Agent Personas

Specialist backend personas for targeted reviews:

| Agent | Role | Perspective |
|-------|------|-------------|
| [code-reviewer](agents/code-reviewer.md) | Senior Staff Engineer | Five-axis code review across correctness, readability, architecture, security, and backend performance |
| [test-engineer](agents/test-engineer.md) | QA Specialist | Test pyramid strategy, Testcontainers/integration coverage, and the Prove-It pattern |
| [security-auditor](agents/security-auditor.md) | Security Engineer | Threat modeling, OWASP Top 10 & API Security audit, authN/authZ, SSRF, secrets, LLM backend security |
| [backend-performance-auditor](agents/backend-performance-auditor.md) | Backend Performance Engineer | Quick/Deep backend performance audits with a Metric-Honesty Rule; run via `/perf` |
| [system-architect](agents/system-architect.md) | Principal System Architect | Capacity estimation, scaling tiers, Redis/CDN/LB/sharding/NoSQL/Time-Series blueprints & SPOF audits; run via `/design` |

See [docs/agents.md](docs/agents.md) for orchestration rules and how personas compose with skills and slash commands.

---

## Reference Checklists

Quick-reference checklists synced automatically into skills via `node scripts/sync-shared-references.js`:

| Reference | Covers |
|-----------|--------|
| [definition-of-done.md](references/definition-of-done.md) | Project-wide standing bar every change clears |
| [testing-patterns.md](references/testing-patterns.md) | Backend testing patterns in C# (xUnit), Java (JUnit 5 + Testcontainers), Go (`testing`/`httptest`), TypeScript, and JavaScript |
| [security-checklist.md](references/security-checklist.md) | Threat modeling, staged-secret scan, authN/authZ, path containment (Go), CORS (C#), RFC 7807 errors (Java), multi-ecosystem dependency security |
| [performance-checklist.md](references/performance-checklist.md) | Latency SLOs, `EXPLAIN ANALYZE`, index strategy, pooling, caching (`singleflight` + coalescing), profiling commands (`k6`, `pprof`, JFR, `dotnet-trace`, V8) |
| [observability-checklist.md](references/observability-checklist.md) | On-call questions, structured logging, RED/USE metrics, OpenTelemetry tracing, symptom-based alerting |
| [messaging-and-resilience-checklist.md](references/messaging-and-resilience-checklist.md) | Service boundaries, Kafka/RabbitMQ reliability, Transactional Outbox/Inbox, circuit breakers, bulkheads, worker shutdown |
| [system-design-and-scaling-checklist.md](references/system-design-and-scaling-checklist.md) | Capacity math, L4/L7 LB & CDN, Redis failure defenses, SQL/NoSQL/Time-Series selection, replication, partitioning, sharding, SPOF audit |
| [orchestration-patterns.md](references/orchestration-patterns.md) | Endorsed multi-persona orchestration patterns and the "personas don't invoke personas" rule |

---

## Validation & Evals

Run the full validation suite locally (requires Node.js 20+):

```bash
node scripts/sync-shared-references.js --check
node scripts/validate-skills.js
node scripts/validate-versions.js
node scripts/validate-reference-links.js
node scripts/validate-commands.js
node scripts/validate-artifact-paths.js
node scripts/run-evals.js --min-rank1 95
node --test scripts/lib/skill-lint-test.js scripts/*-test.js
bash hooks/session-start-test.sh
bash hooks/sdd-cache-test.sh
bash hooks/simplify-ignore-test.sh
```

---

## Attribution & License

MIT License. Based on [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) by Addy Osmani and contributors, adapted for backend engineering by [Naim Sulejmani](https://github.com/naimsulejmani).
