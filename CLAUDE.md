# agent-skills-backend

This is the `agent-skills-backend` project — a backend-focused collection of production-grade engineering skills for AI coding agents across C#, Java, Go, TypeScript, and JavaScript.

> **Scope:** This file configures agents working on the [`naimsulejmani/agent-skills-backend`](https://github.com/naimsulejmani/agent-skills-backend) repository itself, not other projects. Don't copy it into another project or a global agent configuration; the reusable assets are the skills in `skills/`.

## Project Structure

```
skills/           → Core backend skills (29 SKILL.md directories)
agents/           → Reusable backend personas (code-reviewer, test-engineer, security-auditor, backend-performance-auditor, system-architect)
hooks/            → Session lifecycle hooks
.claude/commands/ → Slash commands (/spec, /design, /plan, /build, /test, /constraints, /review, /code-simplify, /perf, /ship)
.gemini/commands/ → Gemini CLI TOML command wrappers (exact parity with .claude/commands/)
commands/         → Antigravity / root TOML command wrappers (exact parity with .claude/commands/)
references/       → Supplementary checklists (definition-of-done, testing, performance, security, observability, messaging-and-resilience, system-design-and-scaling, orchestration)
evals/            → Skill eval cases + framework (see evals/README.md)
docs/             → Setup guides for different tools
```

## Skills by Phase

**Meta:** using-agent-skills
**Define:** interview-me, idea-refine, spec-driven-development, constraint-driven-development
**Plan & Architecture:** planning-and-task-breakdown, system-design-and-scaling, redis-and-distributed-caching, data-storage-sharding-and-nosql
**Build:** incremental-implementation, test-driven-development, context-engineering, source-driven-development, doubt-driven-development, api-and-interface-design, microservices-and-event-driven, background-jobs-and-workers, database-and-code-first-migrations
**Verify:** debugging-and-error-recovery
**Review:** code-review-and-quality, code-simplification, security-and-hardening, performance-optimization
**Ship:** git-workflow-and-versioning, ci-cd-and-automation, deprecation-and-migration, documentation-and-adrs, observability-and-instrumentation, shipping-and-launch

## Conventions

- Every skill lives in `skills/<name>/SKILL.md`
- YAML frontmatter with `name` and `description` fields
- Description starts with what the skill does (third person), followed by trigger conditions ("Use when...")
- Every skill has: Overview, When to Use, Process, Common Rationalizations, Red Flags, Verification
- Keep every `SKILL.md` focused on backend engineering (no browser/UI/WCAG-only workflows) and under 500 lines
- Keep code examples idiomatic across C#, Java, Go, TypeScript, and JavaScript for backend services
- Shared references live in root `references/`; run `node scripts/sync-shared-references.js` after editing any shared checklist or link

## Commands

- Validate skills & personas: `node scripts/validate-skills.js`
- Validate command parity: `node scripts/validate-commands.js`
- Validate links & sync: `node scripts/validate-reference-links.js && node scripts/sync-shared-references.js --check`
- Validate manifests & artifact paths: `node scripts/validate-versions.js && node scripts/validate-artifact-paths.js`
- Routing evals: `node scripts/run-evals.js --min-rank1 95`
- Unit & contract tests: `node --test scripts/lib/skill-lint-test.js scripts/*-test.js`

## Boundaries

- Always: Follow [docs/skill-anatomy.md](docs/skill-anatomy.md) when editing or adding skills
- Always: Keep commands synced across `.claude/commands/`, `.gemini/commands/`, and `commands/`
- Always: Run `node scripts/sync-shared-references.js` after editing `references/`
- Never: Re-introduce frontend-only workflows (DOM, CSS, browser DevTools, WCAG UI audits)
- Never: Edit generated copies in `skills/<name>/references/shared/` by hand
