# Using agent-skills-backend with GitHub Copilot CLI

The standalone `copilot` command-line tool installs this repository as an **Agent Plugins 1.0** plugin and automatically loads all **29 backend skills**, **10 lifecycle slash commands**, and **5 specialist agent personas**. For Copilot inside VS Code, see [copilot-setup.md](copilot-setup.md) instead — the setup and invocation model are different.

## Install

**Directly from the repository** (shortest):

```bash
copilot plugin install naimsulejmani/agent-skills-backend
```

**Or via this repository's marketplace** — register it first, then install from it (`naimsulejmani-agent-skills-backend` is the marketplace name declared in `.claude-plugin/marketplace.json`):

```bash
copilot plugin marketplace add naimsulejmani/agent-skills-backend
copilot plugin install agent-skills-backend@naimsulejmani-agent-skills-backend
```

**From a local clone**, for a session-scoped development install:

```bash
git clone https://github.com/naimsulejmani/agent-skills-backend.git
copilot --plugin-dir /path/to/agent-skills-backend
```

`--plugin-dir` loads the plugin for that session only and installs nothing persistently — use it while editing skills, agents, or commands.

## Verify

```bash
copilot plugin list   # agent-skills-backend (v1.0.0)
copilot skill list    # all 29 skills + 10 lifecycle commands under "Plugin skills"
```

In an interactive session:
- `/skills list` shows the 29 skills and 10 slash commands (`/spec`, `/design`, `/plan`, `/build`, `/test`, `/constraints`, `/review`, `/perf`, `/code-simplify`, `/ship`).
- `/agent` lists the 5 custom agent personas (`agent-skills-backend:code-reviewer`, `agent-skills-backend:security-auditor`, `agent-skills-backend:test-engineer`, `agent-skills-backend:backend-performance-auditor`, `agent-skills-backend:system-architect`).

## What you get

The root `plugin.json` declares the [Agent Plugins 1.0.0](https://agent-plugins.org) schema and takes precedence over `.claude-plugin/plugin.json`:

- **29 Portable Skills (`skills/<name>/SKILL.md`):** Auto-discovered via the open Agent Plugins convention.
- **10 Slash Commands (`com.github.copilot/commands/*.md`):** `/spec`, `/design`, `/plan`, `/build`, `/test`, `/constraints`, `/review`, `/perf`, `/code-simplify`, and `/ship`.
- **5 Custom Agent Personas (`com.github.copilot/agents/*.agent.md`):**
  - `agent-skills-backend:code-reviewer`
  - `agent-skills-backend:security-auditor`
  - `agent-skills-backend:test-engineer`
  - `agent-skills-backend:backend-performance-auditor`
  - `agent-skills-backend:system-architect`

For manifest precedence and per-component paths, see the [CLI plugin reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference) and [Creating plugins](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating).

## Usage

**Invoke a slash command in interactive chat:**

```text
/spec Build a multi-tenant billing service in Go with PostgreSQL and Kafka
/design Estimate capacity and design caching and sharding for 1M DAU
/build auto
/perf Audit p95 latency and SQL plans on the orders endpoint
/ship
```

**Launch directly with a custom agent persona:**

```bash
copilot --agent agent-skills-backend:system-architect
copilot --agent agent-skills-backend:code-reviewer
copilot --agent agent-skills-backend:security-auditor
copilot --agent agent-skills-backend:test-engineer
copilot --agent agent-skills-backend:backend-performance-auditor
```

**Or invoke any skill by name / natural language prompt:**

> Use the `redis-and-distributed-caching` skill to harden our product catalog cache against penetration, hot-key stampedes, and avalanches.

> Use the `database-and-code-first-migrations` skill to generate a safe zero-downtime migration for adding a non-nullable column.

## Troubleshooting

| Symptom | What to check |
|---------|---------------|
| `plugin install` can't resolve `agent-skills-backend@naimsulejmani-agent-skills-backend` | Run `copilot plugin marketplace add naimsulejmani/agent-skills-backend` first — or install directly with `copilot plugin install naimsulejmani/agent-skills-backend`. |
| Plugin installed but no skills/agents | Run `copilot plugin list` and `copilot skill list` (or `/skills list` and `/agent` in session). Verify root `plugin.json` conforms to the [Agent Plugins 1.0.0 schema](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) (`author` must be an object, not a string). |
| Custom agent not found | Use the namespaced agent ID `agent-skills-backend:<persona>` (e.g. `copilot --agent agent-skills-backend:system-architect`). |
| Local edits aren't reflected | Start a fresh session, or run `copilot --plugin-dir /path/to/agent-skills-backend`. |
