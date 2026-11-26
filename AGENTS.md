# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Cursor, Copilot, Antigravity, Codex, OpenCode, etc.) when working with code in this repository.

> **Scope:** This file configures agents working on the [`naimsulejmani/agent-skills-backend`](https://github.com/naimsulejmani/agent-skills-backend) repository itself. It is not meant to be copied into other projects or into a global agent configuration; the reusable assets are the skills in `skills/`, not this file.

## Repository Overview

A backend-focused collection of production-grade engineering skills for AI coding agents across C#, Java, Go, TypeScript, and JavaScript, adapted from [`addyosmani/agent-skills`](https://github.com/addyosmani/agent-skills).

## OpenCode Integration

OpenCode uses a **skill-driven execution model** powered by the `skill` tool and this repository's `/skills` directory.

### Core Rules

- If a task matches a skill, you MUST invoke it
- Skills are located in `skills/<skill-name>/SKILL.md`
- Never implement directly if a skill applies
- Always follow the skill instructions exactly (do not partially apply them)

### Intent → Skill Mapping

The agent should automatically map user intent to backend skills:

- Feature / new backend service or endpoint → `spec-driven-development`, then `incremental-implementation`, `test-driven-development`
- Planning / task breakdown → `planning-and-task-breakdown`
- System design, capacity math, load balancers, CDN, rate limiters, scaling → `system-design-and-scaling`
- Redis architecture, data structures, cache penetration/avalanche/breakdown, distributed locks → `redis-and-distributed-caching`
- SQL vs. NoSQL vs. Time-Series, read replicas, partitioning, sharding, quorum math → `data-storage-sharding-and-nosql`
- Bug / failure / unexpected runtime or DB behavior → `debugging-and-error-recovery`
- Code review → `code-review-and-quality`
- Refactoring / simplification → `code-simplification`
- API, gRPC, GraphQL, or service contract design → `api-and-interface-design`
- Microservices, Kafka, RabbitMQ, sagas, circuit breakers, bulkheads → `microservices-and-event-driven`
- Transactional outbox, inbox deduplication, background workers, cron jobs → `background-jobs-and-workers`
- Code-first entities, EF Core / JPA / Prisma / Drizzle / Go migrations → `database-and-code-first-migrations`
- SonarQube quality gate, duplication `< 3%`, complexity thresholds → `constraint-driven-development` + `ci-cd-and-automation`
- Security audit / authN / authZ / SSRF / supply-chain review → `security-and-hardening`
- Latency, SQL query plan, pooling, or caching optimization → `performance-optimization`
- Logging, metrics, tracing, alerts → `observability-and-instrumentation`

### Lifecycle Mapping (Implicit Commands)

- DEFINE → `spec-driven-development`
- PLAN → `planning-and-task-breakdown`
- BUILD → `incremental-implementation` + `test-driven-development`
- VERIFY → `debugging-and-error-recovery`
- REVIEW → `code-review-and-quality`
- SHIP → `shipping-and-launch`

### Execution Model

For every request:

1. Determine if any skill applies (even 1% chance)
2. Invoke the appropriate skill using the `skill` tool
3. Follow the skill workflow strictly
4. Only proceed to implementation after required steps (spec, plan, etc.) are complete

### Anti-Rationalization

Ignore thoughts such as "This is too small for a skill", "I can just quickly implement this", or "I'll gather context first" — check for and apply matching skills first.

## Orchestration: Personas, Skills, and Commands

This repo has three composable layers:

- **Skills** (`skills/<name>/SKILL.md`) — workflows with steps and exit criteria. The *how*.
- **Personas** (`agents/<role>.md`) — specialist backend roles with a perspective and output format. The *who*.
- **Slash commands** (`.claude/commands/*.md`, `.gemini/commands/*.toml`, `commands/*.toml`) — user-facing entry points. The *when*.

Composition rule: **the user (or a slash command) is the orchestrator. Personas do not invoke other personas.** A persona may invoke skills.

The only multi-persona orchestration pattern this repo endorses is **parallel fan-out with a merge step** — used by `/ship` to run `code-reviewer`, `security-auditor`, and `test-engineer` concurrently and synthesize their reports. See [docs/agents.md](docs/agents.md) and [references/orchestration-patterns.md](references/orchestration-patterns.md).

## Creating or Updating a Skill

Run the pre-flight checks in [CONTRIBUTING.md](CONTRIBUTING.md#before-proposing-a-new-skill) and follow [docs/skill-anatomy.md](docs/skill-anatomy.md). Every skill lives at `skills/<kebab-case-name>/SKILL.md` with valid YAML frontmatter (`name`, `description`), backend-appropriate examples (C#, Java, Go, TypeScript, JavaScript), and a matching eval file in `evals/cases/<name>.json`.
