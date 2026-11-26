---
name: code-simplification
description: Simplifies backend code for clarity without changing behavior. Use when refactoring code for clarity without changing behavior. Use when code works but is harder to read, maintain, or extend than it should be. Use when reviewing code that has accumulated unnecessary complexity. Use when asked to simplify, clean up, or reduce the nesting of a function or module that already works, even when the code is pasted inline and nothing else needs to change.
---

# Code Simplification

> Inspired by the [Claude Code Simplifier plugin](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/code-simplifier/agents/code-simplifier.md). Adapted here as a model-agnostic, process-driven skill for backend services across C#, Java, Go, TypeScript, and JavaScript.

## Overview

Simplify code by reducing complexity while preserving exact behavior. The goal is not fewer lines — it's code that is easier to read, understand, modify, and debug. Every simplification must pass a simple test: "Would a new backend engineer on call at 3 AM understand this faster than the original?"

## When to Use

- After a feature is working and tests pass, but the implementation feels heavier than it needs to be
- During code review when readability or complexity issues are flagged
- When you encounter deeply nested conditionals, long service methods, or unclear names
- When refactoring code written under incident or deadline pressure
- When consolidating related logic scattered across files
- After merging changes that introduced duplication or inconsistency

**When NOT to use:**

- Code is already clean and readable — don't simplify for the sake of it
- You don't understand what the code does yet — comprehend before you simplify
- The code is on a measured hot path and the "simpler" version is measurably slower
- You're about to replace or delete the module entirely

## The Five Principles

### 1. Preserve Behavior Exactly

Don't change what the code does — only how it expresses it. All inputs, outputs, side effects, HTTP status codes, error types, transaction boundaries, and edge cases must remain identical.

```
ASK BEFORE EVERY CHANGE:
→ Does this produce the same output for every input?
→ Does this preserve the same error types, status codes, and log events?
→ Does this preserve side effects, locking, and transaction ordering?
→ Do all existing tests still pass without modification?
```

### 2. Follow Project Conventions

Simplification means making code more consistent with the codebase, not imposing external preferences:

```
1. Read CLAUDE.md / AGENTS.md / project style guides
2. Study how neighboring handlers, services, and repositories handle similar patterns
3. Match the project's style for:
   - Error handling (exceptions vs. Result types vs. Go error wrapping)
   - Naming and package/namespace layout
   - Async/concurrency patterns and cancellation propagation
   - Dependency injection and configuration style
```

### 3. Prefer Clarity Over Cleverness

Explicit code beats compact code when the compact version requires a mental stack to parse.

```typescript
// UNCLEAR: Dense ternary chain
const tier = isSuspended ? 'suspended' : isEnterprise ? 'enterprise' : isTrial ? 'trial' : 'standard';

// CLEAR: Early returns read top to bottom
function resolveAccountTier(account: Account): AccountTier {
  if (account.isSuspended) return 'suspended';
  if (account.isEnterprise) return 'enterprise';
  if (account.isTrial) return 'trial';
  return 'standard';
}
```

### 4. Maintain Balance

Watch for over-simplification traps:

- **Inlining too aggressively** — removing a well-named domain helper makes callers harder to understand
- **Combining unrelated responsibilities** — merging two focused functions into one multi-purpose function increases coupling
- **Removing load-bearing abstractions** — interfaces for storage or external gateways often exist for testability or swappability
- **Optimizing for line count** — fewer lines is not the goal; faster comprehension is

### 5. Scope to What Changed

Default to simplifying recently modified code. Avoid drive-by refactors of unrelated modules unless explicitly asked.

## The Simplification Process

### Step 1: Understand Before Touching (Chesterton's Fence)

Before changing or removing anything, understand why it exists:

```
BEFORE SIMPLIFYING, ANSWER:
- What is this code's responsibility and concurrency model?
- What calls it? What external resources (DB, cache, queue) does it touch?
- What are the edge cases, retry semantics, and error paths?
- Are there tests defining its expected behavior?
- Check git blame: was a "weird" guard added for a real production incident?
```

### Step 2: Identify Simplification Opportunities

**Structural complexity:**

| Pattern | Signal | Simplification |
|---------|--------|----------------|
| Deep nesting (3+ levels) | Arrowhead `if` blocks | Invert conditions into guard clauses / early returns |
| Long methods (50+ lines) | Validation + domain + persistence mixed together | Split into focused methods with intent-revealing names |
| Nested ternaries | Hard to trace precedence | Replace with `switch` expressions, guard clauses, or lookup maps |
| Boolean parameter flags | `syncOrders(true, false, true)` | Replace with an options struct/record or explicit methods |
| Repeated conditionals | Same authorization/state check repeated everywhere | Extract a domain predicate or policy helper |

**Naming and redundancy:**

| Pattern | Signal | Simplification |
|---------|--------|----------------|
| Generic names | `data`, `res`, `tmp`, `mgr`, `helper` | Rename to domain terms: `invoiceBatch`, `validationErrors` |
| Misleading names | `getOrder()` that also mutates status | Rename to reveal side effects (`claimNextOrder()`) |
| What-comments | `// increment retry count` | Delete — keep only *why*-comments (incident refs, protocol quirks) |
| Speculative abstractions | Single-implementation factory/strategy with no testability gain | Inline to direct call |
| Dead code | Unreachable branches, unused imports, commented-out blocks | Delete after confirming unused |

### Step 3: Apply Changes Incrementally

Make one simplification at a time and run tests after each change. **Submit refactoring changes separately from feature or bug fix PRs.**

```
FOR EACH SIMPLIFICATION:
1. Make the change
2. Run the test suite
3. If tests pass → commit (or proceed to next step)
4. If tests fail → revert and reconsider
```

**The Rule of 500:** If a refactoring would touch more than 500 lines, invest in automated tooling (IDE refactorings, `gofmt -r`, Roslyn analyzers, OpenRewrite, AST codemods) rather than manual edits.

### Step 4: Verify the Result

Compare before and after: is the diff genuinely easier to read, consistent with project conventions, and free of subtle behavior drift? If not, revert.

## Language-Specific Guidance

### C# (.NET)

```csharp
// SIMPLIFY: Deep nesting -> guard clauses + switch expression
// Before
public decimal CalculateFee(Order order)
{
    if (order != null)
    {
        if (order.Status == OrderStatus.Cancelled) return 0m;
        else
        {
            if (order.Tier == CustomerTier.Enterprise) return order.Total * 0.01m;
            else if (order.Tier == CustomerTier.Standard) return order.Total * 0.03m;
            else return order.Total * 0.05m;
        }
    }
    throw new ArgumentNullException(nameof(order));
}

// After
public decimal CalculateFee(Order order)
{
    ArgumentNullException.ThrowIfNull(order);
    if (order.Status == OrderStatus.Cancelled) return 0m;

    var rate = order.Tier switch
    {
        CustomerTier.Enterprise => 0.01m,
        CustomerTier.Standard   => 0.03m,
        _                       => 0.05m,
    };
    return order.Total * rate;
}
```

### Java

```java
// SIMPLIFY: Verbose null/empty checks & imperative grouping -> guard clauses + Streams
// Before
public Map<String, Long> countActiveByTenant(List<Job> jobs) {
    Map<String, Long> counts = new HashMap<>();
    for (Job job : jobs) {
        if (job.isActive()) {
            counts.put(job.tenantId(), counts.getOrDefault(job.tenantId(), 0L) + 1L);
        }
    }
    return counts;
}

// After
public Map<String, Long> countActiveByTenant(List<Job> jobs) {
    return jobs.stream()
        .filter(Job::isActive)
        .collect(Collectors.groupingBy(Job::tenantId, Collectors.counting()));
}
```

### Go

```go
// SIMPLIFY: Deeply nested error/permission checks -> flat happy path (left-aligned)
// Before
func processJob(ctx context.Context, job *Job) error {
	if job != nil {
		if job.Valid() {
			if err := authorize(ctx, job); err == nil {
				return execute(ctx, job)
			} else {
				return err
			}
		} else {
			return ErrInvalidJob
		}
	}
	return ErrNilJob
}

// After
func processJob(ctx context.Context, job *Job) error {
	if job == nil {
		return ErrNilJob
	}
	if !job.Valid() {
		return ErrInvalidJob
	}
	if err := authorize(ctx, job); err != nil {
		return err
	}
	return execute(ctx, job)
}
```

### TypeScript / JavaScript (Node.js)

```javascript
// SIMPLIFY: Chained reduce copying accumulator every step -> explicit Map loop
// Before
const counts = events.reduce((acc, ev) => ({
  ...acc,
  [ev.type]: (acc[ev.type] ?? 0) + 1,
}), {});

// After (O(n) instead of O(n²), and immediately clear)
const counts = new Map();
for (const ev of events) {
  counts.set(ev.type, (counts.get(ev.type) ?? 0) + 1);
}

// SIMPLIFY: Redundant boolean branch
// Before: if (port > 0 && port <= 65535) { return true; } return false;
// After:
export const isValidPort = (port) => Number.isInteger(port) && port > 0 && port <= 65535;
```

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "It's working, no need to touch it" | Hard-to-read backend code slows every incident response and hides subtle bugs. |
| "Fewer lines is always simpler" | A 1-line nested ternary or clever stream chain is harder to debug than 5 clear lines. |
| "I'll just quickly simplify this unrelated service too" | Unscoped refactors bloat diffs and risk regressions outside your review scope. |
| "The types make it self-documenting" | Types describe shape, not domain intent or invariants. Clear naming explains *why*. |
| "This abstraction might be useful later" | Speculative indirection is maintenance tax without return. Remove it until a real second use case exists. |
| "I'll refactor while adding this endpoint" | Separate refactors from feature changes so each PR is safe to review and revert independently. |

## Red Flags

- Simplification that requires modifying existing behavioral tests to pass (you changed behavior)
- "Simplified" code that is denser or harder to trace than the original
- Removing error handling, timeouts, or cancellation tokens because "it looks cleaner"
- Simplifying concurrency or transaction code without understanding why locks/guards exist
- Batching many unrelated simplifications into one massive commit

## Verification

After completing a simplification pass:

- [ ] All existing tests pass without modification
- [ ] Build/compiler succeeds with zero new warnings
- [ ] Linter and formatter pass
- [ ] Each simplification is small, reviewable, and separate from feature changes
- [ ] No error handling, timeouts, cancellation checks, or security guards were weakened
- [ ] No dead code or unused imports remain
- [ ] A teammate reviewing the diff would agree comprehension improved
