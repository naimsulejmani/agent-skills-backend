# Using agent-skills-backend with Antigravity CLI (agy)

The `agent-skills-backend` package installs as a native plugin in the Antigravity CLI (`agy`), loading all **29 backend skills** (`skills/`) and all **5 specialist subagent personas** (`agents/`).

## Setup

### Option 1: Native Plugin Installation (Recommended)

Antigravity CLI has a first-class [plugin system](https://www.agy.dev/docs/plugins/) that discovers skills and agents directly from the plugin root. Native plugins do not expose a separate `commands/` directory; instead, every skill in `skills/` is directly invokable via `/agent-skills-backend:<skill-name>`. See [Lifecycle Workflows and Command Compatibility](#lifecycle-workflows-and-command-compatibility).

**Install from the remote repository:**

```bash
agy plugin install https://github.com/naimsulejmani/agent-skills-backend.git
```

**Install from a local clone:**

1. Clone the repository:
   ```bash
   git clone https://github.com/naimsulejmani/agent-skills-backend.git
   ```
2. Install the plugin using `agy`:
   ```bash
   agy plugin install /path/to/agent-skills-backend
   ```

This validates the plugin and installs it into your global Antigravity configuration directory (`~/.gemini/config/plugins/agent-skills-backend/`).

> **Note:** on current `agy` releases, plugins land under `~/.gemini/config/plugins/`, not the legacy `~/.gemini/antigravity-cli/plugins/` path used by older versions.

### Option 2: Import from Gemini CLI

If you already installed `agent-skills-backend` under Gemini CLI, you can import it directly:
```bash
agy plugin import gemini
```

Verify the active plugin:
```bash
agy plugin list
```

---

## Lifecycle Workflows and Command Compatibility

Antigravity's native plugin architecture treats **skills** (`skills/<name>/SKILL.md`) as the single invokable workflow unit — native plugins with a root `plugin.json` do not load `commands/*.toml` or `.claude/commands/*.md`.

Invoke the native plugin skills and personas directly in `agy`:

| Lifecycle Step | Direct Antigravity invocation | Notes |
|----------------|-------------------------------|-------|
| `/spec` | `/agent-skills-backend:spec-driven-development` | Writes a structured spec before code |
| `/design` | Select `system-architect` from `/agents` (or `/agent-skills-backend:system-design-and-scaling`) | Capacity math, scaling tiers, Redis, LB/CDN, sharding/NoSQL/Time-Series |
| `/constraints` | `/agent-skills-backend:constraint-driven-development` | Defines and enforces the project's quality bar |
| `/plan` | `/agent-skills-backend:planning-and-task-breakdown` | Breaks specs into vertical slices |
| `/build` | `/agent-skills-backend:incremental-implementation` | Pair with `/agent-skills-backend:test-driven-development` |
| `/test` | `/agent-skills-backend:test-driven-development` | Runs the red-green-refactor workflow |
| `/review` | `/agent-skills-backend:code-review-and-quality` | Runs the five-axis review workflow |
| `/code-simplify` | `/agent-skills-backend:code-simplification` | Simplifies without changing behavior |
| `/perf` | Select `backend-performance-auditor` from `/agents` | Backend performance audit persona |
| `/ship` | `/agent-skills-backend:shipping-and-launch` | Invoke `code-reviewer`, `security-auditor`, and `test-engineer` subagents in parallel |

---

## Skills & Discovery

Antigravity automatically discovers all 29 skills inside the plugin's `skills/` directory:
* Antigravity matches user tasks and intents to relevant skills on demand via progressive disclosure.
* You can also explicitly invoke any skill with `/agent-skills-backend:<skill-name>`.

---

## Verification & Validation

Validate a local clone before installing:
```bash
agy plugin validate /path/to/agent-skills-backend
```

Expected output reports `skills 29 · agents 5`. Then start a fresh `agy` session and type `/agent-skills-backend:` to browse skills or `/agents` to browse the 5 personas.

---

## How It Works

### 1. On-Demand Skill Activation
Antigravity CLI automatically discovers every `SKILL.md` under `skills/`. Using the frontmatter `description`, the agent activates the right workflow when your request matches:
- **Plan high-scale architecture** → `system-design-and-scaling`, `redis-and-distributed-caching`, `data-storage-sharding-and-nosql`
- **Design a new service** → `spec-driven-development`, `api-and-interface-design`
- **Build microservices / outbox / migrations** → `microservices-and-event-driven`, `background-jobs-and-workers`, `database-and-code-first-migrations`
- **Implement or fix a bug** → `incremental-implementation`, `test-driven-development`, `debugging-and-error-recovery`

### 2. Specialized Agent Personas
The plugin registers all 5 reusable subagent personas from `agents/`:
- `code-reviewer.md`
- `security-auditor.md`
- `test-engineer.md`
- `backend-performance-auditor.md`
- `system-architect.md`

Invoke these personas via `/agents` or when delegating tasks to subagents.

---

## Configuration & Customization

### Project-Specific Enforcements (`AGENTS.md`)
To enforce strict skill compliance (e.g., requiring a spec or plan before writing code), create a project-specific `AGENTS.md` in the root of your own repository. Do not copy this repo's contributor-scoped `AGENTS.md` or `CLAUDE.md` into your application project.

### Sandbox Mode
To run skills or scripts with restricted terminal permissions:
```bash
agy --sandbox
```
