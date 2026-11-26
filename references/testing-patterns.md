# Backend Testing Patterns Reference (C#, Java, Go, TypeScript, JavaScript)

Quick reference of backend testing patterns across C# (xUnit), Java (JUnit 5 + Spring Boot), Go (`testing` + `httptest`), and TypeScript/JavaScript (Vitest / `node:test` + Supertest) illustrating the universal principles from the `test-driven-development` skill. Follow the same principles (Arrange-Act-Assert, naming, boundary-only mocking, real integration boundaries) with the repository's own test framework and commands.

## Table of Contents

- [Test Structure (Arrange-Act-Assert)](#test-structure-arrange-act-assert)
- [Test Naming Conventions](#test-naming-conventions)
- [Mocking and Fakes at Boundaries](#mocking-and-fakes-at-boundaries)
- [API and Integration Testing](#api-and-integration-testing)
- [Database and Container Testing](#database-and-container-testing)
- [Contract and Concurrency Testing](#contract-and-concurrency-testing)
- [Test Anti-Patterns](#test-anti-patterns)

## Test Structure (Arrange-Act-Assert)

### C# (xUnit)

```csharp
[Fact]
public void CreateTask_ValidInput_SetsDefaultPendingStatus()
{
    // Arrange
    var input = new CreateTaskInput("Process invoice", Priority.High);

    // Act
    var task = TaskFactory.Create(input);

    // Assert
    Assert.Equal("Process invoice", task.Title);
    Assert.Equal(Priority.High, task.Priority);
    Assert.Equal(TaskStatus.Pending, task.Status);
}
```

### Go (`testing`)

```go
func TestCreateTask_SetsDefaultPendingStatus(t *testing.T) {
	// Arrange
	input := CreateTaskInput{Title: "Process invoice", Priority: PriorityHigh}

	// Act
	got, err := CreateTask(input)

	// Assert
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.Status != StatusPending {
		t.Errorf("got status %q, want %q", got.Status, StatusPending)
	}
}
```

## Test Naming Conventions

Name tests so failures read like specifications: `[unit] [expected behavior] [condition]`.

### Java (JUnit 5)

```java
@DisplayName("TaskService.createTask")
class TaskServiceTest {
    @Test void createsTaskWithDefaultPendingStatus() { /* ... */ }
    @Test void throwsValidationExceptionWhenTitleIsBlank() { /* ... */ }
    @Test void trimsWhitespaceFromTitle() { /* ... */ }
    @Test void assignsUniqueIdForEachTask() { /* ... */ }
}
```

### TypeScript (Vitest / Jest)

```typescript
describe('TaskService.createTask', () => {
  it('creates a task with default pending status', () => {});
  it('throws ValidationError when title is empty', () => {});
  it('trims whitespace from title', () => {});
  it('generates a unique ID for each task', () => {});
});
```

## Mocking and Fakes at Boundaries

### Mock at Boundaries Only

```
Mock or fake these:            Don't mock these:
├── External HTTP / gRPC APIs  ├── Domain entities and value objects
├── Message brokers / queues   ├── Business rules and services
├── Clocks / randomness        ├── Data mappers and serializers
├── Payment / email providers  ├── Validation logic
└── File system / object store └── Pure helper functions
```

Prefer real implementations and in-memory fakes over interaction mocks.

### Go (In-Memory Fake via Interface)

```go
type fakeTaskRepo struct {
	tasks map[string]Task
}

func (f *fakeTaskRepo) Save(_ context.Context, task Task) error {
	f.tasks[task.ID] = task
	return nil
}

func (f *fakeTaskRepo) FindByID(_ context.Context, id string) (Task, error) {
	task, ok := f.tasks[id]
	if !ok {
		return Task{}, ErrNotFound
	}
	return task, nil
}
```

### Java (Mockito at External Client Boundary)

```java
@ExtendWith(MockitoExtension.class)
class PaymentServiceTest {
    @Mock StripeGateway stripeGateway; // External HTTP boundary

    @Test
    void returnsDeclinedReceiptWhenProviderRejectsCard() {
        when(stripeGateway.charge("ord_1", 2500))
            .thenThrow(new CardDeclinedException("insufficient_funds"));

        var service = new PaymentService(stripeGateway, new InMemoryLedger());
        var result = service.capture("ord_1", 2500);

        assertEquals(PaymentState.DECLINED, result.state());
    }
}
```

### C# (NSubstitute at External Boundary)

```csharp
var clock = Substitute.For<TimeProvider>();
clock.GetUtcNow().Returns(new DateTimeOffset(2026, 1, 15, 0, 0, 0, TimeSpan.Zero));

var service = new InvoiceService(new InMemoryInvoiceRepo(), clock);
var overdue = service.IsOverdue(dueDate: new DateOnly(2026, 1, 10));

Assert.True(overdue);
```

## API and Integration Testing

Exercise real routing, serialization, validation middleware, and auth filters rather than invoking controller methods directly.

### JavaScript (Node.js + Supertest)

```javascript
import request from 'supertest';
import { app } from '../src/app.js';

describe('POST /api/tasks', () => {
  it('creates a task and returns 201', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .send({ title: 'Reconcile ledger' })
      .set('Authorization', `Bearer ${testToken}`)
      .expect(201);

    expect(response.body).toMatchObject({
      id: expect.any(String),
      title: 'Reconcile ledger',
      status: 'pending',
    });
  });

  it('returns 422 for invalid input', async () => {
    const response = await request(app)
      .post('/api/tasks')
      .send({ title: '' })
      .set('Authorization', `Bearer ${testToken}`)
      .expect(422);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 401 without authentication', async () => {
    await request(app)
      .post('/api/tasks')
      .send({ title: 'Reconcile ledger' })
      .expect(401);
  });
});
```

### Go (`net/http/httptest`)

```go
func TestCreateTaskEndpoint_Returns422OnEmptyTitle(t *testing.T) {
	srv := httptest.NewServer(NewRouter(newFakeRepo(), stubAuth()))
	defer srv.Close()

	resp, err := http.Post(srv.URL+"/api/tasks", "application/json",
		strings.NewReader(`{"title":""}`))
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusUnprocessableEntity {
		t.Fatalf("got status %d, want 422", resp.StatusCode)
	}
}
```

### C# (ASP.NET Core `WebApplicationFactory`)

```csharp
public class TasksEndpointTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task PostTasks_Unauthenticated_Returns401()
    {
        var client = factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/tasks", new { title = "Audit logs" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
```

## Database and Container Testing

Mocking a database client does not test SQL syntax, unique constraints, transaction isolation, or rollback behavior. Run repository and migration tests against a real engine via Testcontainers or an ephemeral CI database.

### Java (Spring Boot + Testcontainers)

```java
@SpringBootTest
@Testcontainers
class OrderRepositoryIntegrationTest {
    @Container
    @ServiceConnection
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    @Autowired OrderRepository repository;

    @Test
    void enforcesUniqueIdempotencyKeyConstraint() {
        repository.insertKey("idem-123", "hash-a");

        assertThrows(DataIntegrityViolationException.class,
            () -> repository.insertKey("idem-123", "hash-b"));
    }
}
```

## Contract and Concurrency Testing

- **Idempotency & races:** Issue concurrent requests with the same `Idempotency-Key` (e.g. `Promise.all`, Go `sync.WaitGroup`, Java `ExecutorService`, C# `Task.WhenAll`) and assert the side effect executed exactly once.
- **Schema contracts:** Validate serialized JSON/Protobuf responses against the committed OpenAPI or `.proto` schema so accidental field renames fail CI before consumers break.
- **Migration reversibility:** Run `up` → `down` → `up` against a clean container database to prove every migration is reversible.

## Test Anti-Patterns

| Anti-Pattern | Problem | Better Approach |
|---|---|---|
| Testing implementation details | Breaks on refactor even when behavior is intact | Assert on HTTP status, response body, and persisted state |
| Mocking the database in repository tests | Misses SQL bugs, constraint violations, and lock behavior | Run against real PostgreSQL/MySQL via Testcontainers |
| Shared mutable state across tests | Order-dependent flakes in parallel runs | Isolate per test via transaction rollback or unique tenant/schema |
| Testing third-party libraries | Wastes time verifying framework internals | Test your own domain rules and boundary integration |
| Skipping tests to pass CI | Hides real regressions | Fix or delete obsolete tests |
| Using `.skip` / `@Disabled` / `t.Skip` permanently | Dead assertions that rot silently | Remove or fix immediately |
| Overly broad assertions (`toBeDefined`, `!= null`) | Misses wrong payloads and edge-case bugs | Assert exact status codes, fields, and error codes |
| Ignoring async/goroutine errors | Swallowed failures produce false passes | Always `await`, propagate errors, and run `go test -race` |
