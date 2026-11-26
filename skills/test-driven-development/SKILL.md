---
name: test-driven-development
description: Drives backend development with tests using the red-green-refactor loop. Use when implementing any logic, fixing any bug, or changing any behavior. Use when you need to prove that code works, when a bug report arrives, or when you're about to modify existing functionality. Use when asked to add tests to a function, fix a bug in it or change its behavior, even when the code is pasted inline, the request does not mention tests and the answer looks obvious from reading it. The skill writes the failing test first and changes the function second, never the change alone.
---

# Test-Driven Development

## Overview

Write a failing test before writing the code that makes it pass. For bug fixes, reproduce the bug with a test before attempting a fix. Tests are proof — "seems right" is not done. A backend codebase with fast, deterministic tests is an AI agent's superpower; one without tests is a liability.

## When to Use

- Implementing any new domain logic, endpoint, worker, or repository behavior
- Fixing any bug (the Prove-It Pattern)
- Modifying existing functionality or query behavior
- Adding edge-case, concurrency, or error-path handling
- Any change that could break existing contracts or invariants

**When NOT to use:** Pure documentation updates, comments, or static configuration tweaks with no behavioral impact.

## Discover the Stack First

The TDD cycle is universal; the commands are not. Before writing the first test, discover how *this* repository tests and use its exact commands for every RED, GREEN, and verification step:

- **Language and build system** — `*.sln`/`*.csproj` (`dotnet test`), `pom.xml` (`./mvnw test`), `build.gradle*` (`./gradlew test`), `go.mod` (`go test ./...`), `package.json` (`npm test` / `vitest` / `node --test`), or a `Makefile`
- **Checked-in wrappers** — prefer `./gradlew`, `./mvnw`, `make test`, or repo scripts over globally installed tools
- **Focused vs. full test commands** — e.g. `dotnet test --filter`, `./gradlew test --tests`, `go test -run TestName ./pkg/...`, `npx vitest run path/to/test`
- **Existing conventions** — where unit vs. integration tests live, Testcontainers setup, naming style, and fixtures
- **Documented CI gates** — check `.github/workflows/` and README to match what gates merges

Never assume `npm test` in a Go, .NET, or Maven/Gradle repository.

## The TDD Cycle

```
    RED                GREEN              REFACTOR
 Write a test    Write minimal code    Clean up the
 that fails  ──→  to make it pass  ──→  implementation  ──→  (repeat)
      │                  │                    │
      ▼                  ▼                    ▼
   Test FAILS        Test PASSES         Tests still PASS
```

### Step 1: RED — Write a Failing Test

Write the test first. Run it and confirm it fails for the expected reason. A test that passes immediately proves nothing.

```go
// Go (RED): Fails because CreateTask does not exist yet
func TestTaskService_CreateTask_SetsDefaults(t *testing.T) {
	svc := NewTaskService(newInMemoryTaskRepo(), fixedClock(t0))

	task, err := svc.CreateTask(context.Background(), CreateTaskInput{Title: "Process payout"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if task.ID == "" || task.Status != StatusPending || !task.CreatedAt.Equal(t0) {
		t.Fatalf("unexpected task defaults: %+v", task)
	}
}
```

### Step 2: GREEN — Make It Pass

Write the minimum code to make the test pass. Do not over-engineer:

```go
// Go (GREEN): Minimal implementation
func (s *TaskService) CreateTask(ctx context.Context, in CreateTaskInput) (Task, error) {
	task := Task{
		ID:        uuid.NewString(),
		Title:     in.Title,
		Status:    StatusPending,
		CreatedAt: s.clock.Now(),
	}
	if err := s.repo.Save(ctx, task); err != nil {
		return Task{}, err
	}
	return task, nil
}
```

### Step 3: REFACTOR — Clean Up

With tests green, improve clarity without changing behavior (extract helpers, tighten naming, remove duplication). Re-run tests after each refactor step.

## The Prove-It Pattern (Bug Fixes)

When a bug is reported, **do not start by editing production code.** Reproduce it with a failing test first.

```
Bug report arrives
       │
       ▼
  Write a test that demonstrates the bug (MUST FAIL)
       │
       ▼
  Implement the minimal fix
       │
       ▼
  Test PASSES (bug fixed + regression guarded)
       │
       ▼
  Run full test suite (verify zero regressions)
```

```csharp
// C# (xUnit) — Bug: "Completing a task does not record CompletedAt"
[Fact]
public async Task CompleteTask_SetsStatusAndTimestamp()
{
    var created = await _service.CreateAsync(new CreateTaskInput("Reconcile ledger"));

    var completed = await _service.CompleteAsync(created.Id);

    Assert.Equal(TaskStatus.Completed, completed.Status);
    Assert.NotNull(completed.CompletedAt); // Fails before fix -> confirms bug
}
```

## The Backend Test Pyramid

Invest effort according to the pyramid — most tests small and fast, progressively fewer at heavier layers:

```
          ╱╲
         ╱  ╲         Contract / System E2E (~5%)
        ╱    ╲        Full service stack, OpenAPI/gRPC contracts, multi-service flows
       ╱──────╲
      ╱        ╲      Integration Tests (~15%)
     ╱          ╲     HTTP routing, real DB (Testcontainers), migrations, queues
    ╱────────────╲
   ╱              ╲   Unit Tests (~80%)
  ╱                ╲  Domain logic, parsers, validators, state transitions (ms each)
 ╱──────────────────╲
```

**The Beyonce Rule:** If you liked it, you should have put a test on it. Refactors, upgrades, and migrations are not responsible for catching regressions in behavior you didn't test.

### Test Sizes (Resource Model)

| Size | Constraints | Speed | Backend Example |
|------|------------|-------|-----------------|
| **Small** | Single process, no I/O, no network, no DB | Milliseconds | Domain rules, pricing calculators, schema validators |
| **Medium** | Localhost only, Testcontainers DB/Redis, no external SaaS | Seconds | HTTP endpoint + SQL repository + migration tests |
| **Large** | Multi-service / staging / load harnesses | Minutes | Cross-service saga E2E, load benchmarks |

## Writing Good Tests

### Test State and Outcomes, Not Internal Interactions

Assert on return values, HTTP responses, and persisted state — not on which internal helper or SQL string was called:

```java
// Java (JUnit 5) — Good: Verifies observable outcome (state-based)
@Test
void listsTasksNewestFirst() {
    repo.save(task("older", Instant.parse("2026-01-01T10:00:00Z")));
    repo.save(task("newer", Instant.parse("2026-01-02T10:00:00Z")));

    List<Task> tasks = service.listTasks(SortOrder.DESC);

    assertEquals(List.of("newer", "older"), tasks.stream().map(Task::title).toList());
}

// Bad: Verifies internal SQL fragment via mock — breaks on valid refactor
```

### DAMP Over DRY in Tests

In tests, **DAMP (Descriptive And Meaningful Phrases)** beats clever shared helpers. Each test should read like a standalone specification without forcing the reader to jump through fixture builders to see what is asserted.

### Prefer Real Implementations Over Mocks

```
Preference order (most to least preferred):
1. Real implementation  → Highest confidence (real domain objects, Testcontainers DB)
2. Fake                 → In-memory implementation of a repository/broker interface
3. Stub                 → Returns canned data for external HTTP client / clock
4. Mock (interaction)   → Verifies method calls — use sparingly at external boundaries
```

For crash recovery, unique constraints, transaction rollbacks, or lock contention, **exercise the real boundary**: an injected exception is not process termination, and a mocked `commit()`/`rollback()` is not a database transaction.

### Arrange-Act-Assert and One Concept Per Test

```typescript
// TypeScript (Vitest) — Arrange-Act-Assert, one behavior per test
describe('InvoiceService.isOverdue', () => {
  it('returns true when current time is past the due date', () => {
    // Arrange
    const invoice = createInvoice({ dueDate: new Date('2026-01-01T00:00:00Z') });

    // Act
    const overdue = isOverdue(invoice, new Date('2026-01-02T00:00:00Z'));

    // Assert
    expect(overdue).toBe(true);
  });
});
```

## API, Database, and Integration Verification

Unit tests alone do not prove a backend service works in production. Verify real runtime boundaries:

| Boundary | What to Verify | Tools |
|----------|----------------|-------|
| **HTTP / gRPC layer** | Status codes, JSON/Protobuf serialization, validation `422`, auth `401`/`403`, headers | `httptest` (Go), `WebApplicationFactory` (C#), `MockMvc`/`WebTestClient` (Java), Supertest (Node) |
| **Database & Migrations** | Real SQL queries, unique constraints, indexes, forward/down/forward migration reversibility, rollbacks | Testcontainers (PostgreSQL, MySQL, Redis), ephemeral CI DB |
| **Concurrency & Idempotency** | Parallel duplicate requests, race detection, optimistic locking | `go test -race`, `Task.WhenAll`, `ExecutorService`, `Promise.all` |
| **API Contracts** | OpenAPI / Protobuf backward compatibility, error envelope consistency | Spectral, `buf breaking`, Schemathesis, Pact |

## Test Anti-Patterns to Avoid

| Anti-Pattern | Problem | Fix |
|---|---|---|
| Testing implementation details | Breaks on refactoring even when behavior is identical | Test public contracts, HTTP responses, and persisted state |
| Mocking the database for SQL logic | Misses query bugs, constraints, and transaction semantics | Run repository tests against real DB via Testcontainers |
| Flaky timing / order-dependent tests | Erodes trust in CI | Inject deterministic clocks; isolate state per test |
| Testing framework internals | Wastes time testing third-party code | Test only your application logic and boundary wiring |
| Over-mocking | Tests pass while production fails | Prefer real implementations > fakes > stubs > mocks |
| Unchecked concurrent races | Heisenbugs under production traffic | Test parallel paths and enable race detectors (`go test -race`) |

## When to Use Subagents for Testing

For complex bug fixes, spawn a subagent to write the failing reproduction test without knowledge of the proposed fix:

```
Main agent: "Spawn a subagent to write a failing test that reproduces: [bug description]."
Subagent: Writes the reproduction test and confirms it fails.
Main agent: Implements the minimal fix and verifies the test passes.
```

## See Also

For multi-language backend testing patterns (C# xUnit, Java JUnit 5 + Testcontainers, Go `testing`/`httptest`, TypeScript/JavaScript Vitest/Supertest), see `references/shared/testing-patterns.md`.

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "I'll write tests after the code works" | Tests written after the fact test implementation, not specification — and often get skipped. |
| "This is too simple to test" | Simple handlers accumulate edge cases fast. The test locks down the contract. |
| "Tests slow me down" | They speed up every future refactor, migration, and upgrade. |
| "I tested it with curl manually" | Manual curl checks evaporate the moment you close the terminal. Automated tests guard forever. |
| "Mocking the DB is faster than Testcontainers" | Fast mocks that miss SQL syntax errors, constraint violations, and deadlocks are false confidence. |
| "Let me run the tests again just to be extra sure" | After a clean run on unchanged code, re-running adds zero evidence. Only re-run after edits. |

## Red Flags

- Writing production logic or endpoints without corresponding tests
- Assuming `npm test` without checking the repository's actual build/test tooling
- Tests that pass on the first run before any code was written (false positive)
- Claiming "all tests pass" without running the suite
- Bug fixes merged without a reproduction test that failed before the fix
- Repository or migration changes tested only with mocked DB clients
- Disabling or skipping tests (`.skip`, `@Disabled`, `[Fact(Skip=...)]`, `t.Skip`) to get CI green
- Running the same test command twice in a row with no intervening edits

## Verification

After completing any implementation:

- [ ] Every new behavior and error path has a corresponding test
- [ ] The full suite passes using the repository's own test command (`dotnet test`, `./gradlew test`, `go test -race ./...`, `npm test`, ...)
- [ ] Bug fixes include a reproduction test that failed before the fix and passes after
- [ ] Integration / DB changes are verified against real runtime boundaries (not purely mocked)
- [ ] Test names clearly describe the expected behavior
- [ ] No tests were skipped, weakened, or deleted to pass CI
- [ ] Coverage hasn't decreased (if tracked)
