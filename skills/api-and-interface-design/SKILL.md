---
name: api-and-interface-design
description: Guides stable backend API and interface design. Use when designing REST, gRPC, or GraphQL APIs, service contracts, module boundaries, or any public interface. Use when defining request/response schemas, error semantics, idempotency guarantees, or contracts between backend services and consumers.
---

# API and Interface Design

## Overview

Design stable, well-documented backend interfaces that are hard to misuse. Good interfaces make the right thing easy and the wrong thing hard. This applies to REST APIs, gRPC services, GraphQL schemas, message-queue events, and internal module boundaries where one component talks to another.

## When to Use

- Designing new HTTP, gRPC, or GraphQL endpoints
- Defining service-to-service or event contracts between teams
- Designing repository, domain, or SDK interfaces
- Establishing a database schema that informs API shape
- Evolving existing public interfaces without breaking consumers

## Core Principles

### Hyrum's Law

> With a sufficient number of users of an API, all observable behaviors of your system will be depended on by somebody, regardless of what you promise in the contract.

Every public behavior — including undocumented quirks, error message text, timing, and ordering — becomes a de facto contract once consumers depend on it:

- **Be intentional about what you expose.** Every observable behavior is a potential commitment.
- **Don't leak implementation details.** Never expose ORM entities, auto-increment internal IDs, or raw driver errors directly.
- **Plan for deprecation at design time.** See `deprecation-and-migration` for safe removal.
- **Tests are not enough.** Even with perfect contract tests, Hyrum's Law means "safe" changes can break real callers who rely on undocumented behavior.

### The One-Version Rule

Avoid forcing consumers to choose between multiple versions of the same dependency or API. Diamond dependency problems arise when different callers require different versions. Design for a world where one version exists at a time — extend additively rather than forking.

### 1. Contract First

Define the contract (OpenAPI, `.proto`, GraphQL SDL, or typed interface) before implementing it.

```typescript
// TypeScript: Define the service contract first
export interface TaskService {
  createTask(input: CreateTaskInput): Promise<Task>;
  listTasks(params: ListTasksParams): Promise<PaginatedResult<Task>>;
  getTask(id: TaskId): Promise<Task>; // Throws NotFoundError if absent
  updateTask(id: TaskId, input: UpdateTaskInput): Promise<Task>; // Partial update
  deleteTask(id: TaskId): Promise<void>; // Idempotent delete
}
```

### 2. Consistent Error Semantics

Pick one error envelope (such as RFC 7807 Problem Details or a structured `ApiError`) and enforce it across every endpoint:

```java
// Java: Single canonical error envelope across the entire API
public record ApiError(String code, String message, Map<String, Object> details) {}

// Consistent HTTP status mapping:
// 400 -> Malformed syntax / unreadable body
// 401 -> Not authenticated
// 403 -> Authenticated, not authorized for this resource/action
// 404 -> Resource not found
// 409 -> Conflict (duplicate key, optimistic concurrency version mismatch, in-flight retry)
// 422 -> Validation failed (semantically invalid input)
// 429 -> Rate limit exceeded (include Retry-After)
// 500 -> Internal server error (generic body, never expose stack traces or SQL)
```

**Don't mix patterns.** If some endpoints return `{ error: "..." }`, others return RFC 7807, and others return `200 OK` with `{ success: false }`, callers cannot write reliable error handling.

### 3. Validate at Boundaries

Trust internal domain code. Validate strictly at system edges where external input enters:

```java
// Java (Spring Boot): Validate at the HTTP boundary with an explicit input DTO
public record CreateTaskRequest(
    @NotBlank @Size(max = 200) String title,
    @Size(max = 2000) String description,
    @NotNull Priority priority
) {}

@PostMapping("/api/tasks")
ResponseEntity<TaskResponse> create(@Valid @RequestBody CreateTaskRequest req) {
    // Downstream domain service trusts validated input
    return ResponseEntity.status(HttpStatus.CREATED).body(taskService.create(req));
}
```

Where validation belongs:
- HTTP / gRPC / GraphQL route handlers (external caller input)
- Message queue consumers and webhook receivers
- Third-party API response parsing (**always treat external API responses as untrusted**)
- Configuration and environment variable loading at startup

Where validation does NOT belong:
- Between internal functions that already share strongly typed contracts
- On records read back from your own trusted database (except during schema migrations)

### 4. Prefer Addition Over Modification

Extend contracts without breaking existing consumers:

```csharp
// C#: Good — additive optional fields with safe defaults
public sealed record CreateTaskInput(
    string Title,
    string? Description = null,
    TaskPriority Priority = TaskPriority.Medium, // Added later, backward-compatible
    IReadOnlyList<string>? Labels = null          // Added later, backward-compatible
);

// Bad — removing Description or changing Priority from string enum to int breaks existing callers
```

### 5. Predictable Naming

| Pattern | Convention | Example |
|---------|-----------|---------|
| REST endpoints | Plural nouns, no verbs | `GET /api/tasks`, `POST /api/tasks` |
| Query params | camelCase (or consistent snake_case) | `?sortBy=createdAt&pageSize=20` |
| JSON fields | camelCase (or consistent snake_case) | `{ createdAt, updatedAt, taskId }` |
| Boolean fields | `is`/`has`/`can` prefix | `isComplete`, `hasAttachments` |
| Enum values | `UPPER_SNAKE` | `"IN_PROGRESS"`, `"COMPLETED"` |

### 6. Honouring an Idempotency Key

Accepting an `Idempotency-Key` header is the contract. Honouring it atomically is the implementation — a key the server accepts but ignores is worse than no key, because callers assume retrying is safe.

**Derive the key from the intent, not the attempt:**

```javascript
// BAD — regenerated on retry or collides across legitimate requests
crypto.randomUUID();           // new key per attempt -> double charge
`${userId}:${amount}`;         // two legitimate $50 charges collapse into one
`${orderId}:${Date.now()}`;    // timestamp changes on every retry

// GOOD — stable per business intent
req.headers['idempotency-key']; // client generates once per intent, reuses on retry
`charge:v1:${orderId}`;         // derived from an immutable domain identifier
```

**Claim atomically. A `SELECT` followed by an `INSERT` is a race:**

```go
// Go: Let the database UNIQUE constraint pick the single winner
func (s *BillingService) Charge(ctx context.Context, key string, body []byte, req ChargeReq) (Receipt, error) {
	reqHash := sha256Hex(body)
	err := s.repo.InsertIdempotencyKey(ctx, key, "in_progress", reqHash)
	if errors.Is(err, ErrUniqueViolation) {
		existing, lookupErr := s.repo.GetIdempotencyKey(ctx, key)
		if lookupErr != nil {
			return Receipt{}, lookupErr
		}
		if existing.RequestHash != reqHash {
			return Receipt{}, ErrIdempotencyPayloadMismatch // Map to HTTP 422
		}
		if existing.State == "in_progress" {
			return Receipt{}, ErrRequestInProgress // Map to HTTP 409 Conflict
		}
		return existing.StoredReceipt, nil // Replay original result
	}
	if err != nil {
		return Receipt{}, err
	}

	receipt, err := s.gateway.Charge(ctx, key, req)
	if err != nil {
		return Receipt{}, err // Record outcome/reconcile on timeout (unknown state)
	}
	_ = s.repo.CompleteIdempotencyKey(ctx, key, receipt)
	return receipt, nil
}
```

**Decide what an in-flight duplicate gets:**

| Strategy | Response | Use when |
|---|---|---|
| Reject | `409 Conflict` | Caller can retry with backoff; simplest and safest |
| Wait | Bounded wait for completion | Caller requires a synchronous answer |
| Return pending | `202 Accepted` + status URL | Long-running asynchronous effects |

**Every call has three outcomes: success, failure, and _unknown_.** A network timeout does not prove the downstream charge failed. Record the intent *before* calling out so a crash or timeout can be reconciled rather than blindly duplicated.

**Set key retention from the longest retry chain** (including dead-letter queue replays and provider dispute windows), not arbitrary disk savings.

## REST API Patterns

### Resource Design

```
GET    /api/tasks              → List tasks (paginated, filterable)
POST   /api/tasks              → Create a task (201 Created + Location header)
GET    /api/tasks/:id          → Get a single task
PATCH  /api/tasks/:id          → Partial update
DELETE /api/tasks/:id          → Idempotent delete (204 No Content)

GET    /api/tasks/:id/comments → List comments for a task (sub-resource)
POST   /api/tasks/:id/comments → Add a comment to a task
```

### Pagination and Partial Updates

Always paginate list endpoints with an upper bound on `pageSize` (or cursor/keyset pagination for large collections):

```json
{
  "data": [],
  "pagination": {
    "nextCursor": "eyJjcmVhdGVkQXQiOiIyMDI2LTAxLTEwVDEyOjAwOjAwWiIsImlkIjoiOTgyMSJ9",
    "pageSize": 20,
    "hasMore": true
  }
}
```

For `PATCH /api/tasks/123`, accept partial objects (`{ "title": "Updated title" }`) and preserve unspecified fields.

## Strong Domain Contracts

### Explicit Variants (TypeScript Discriminated Unions / Java Sealed Interfaces)

```typescript
type TaskStatus =
  | { type: 'pending' }
  | { type: 'in_progress'; assigneeId: string; startedAt: Date }
  | { type: 'completed'; completedAt: Date; completedBy: string }
  | { type: 'cancelled'; reason: string; cancelledAt: Date };
```

### Strongly Typed IDs (C# `readonly record struct`)

```csharp
// Prevents accidentally passing a UserId where a TaskId is expected at compile time
public readonly record struct TaskId(Guid Value);
public readonly record struct UserId(Guid Value);

public interface ITaskRepository
{
    Task<TaskEntity?> FindByIdAsync(TaskId id, CancellationToken ct);
}
```

### Input/Output Separation

Keep request DTOs, domain models, and response DTOs distinct so server-generated fields (`id`, `createdAt`, `updatedAt`, `version`) and internal fields (`passwordHash`, `tenantSecret`) never bleed across boundaries.

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "We'll document the API later" | The schema/types ARE the contract. Define them first so clients and servers build against the same truth. |
| "We don't need pagination for now" | You will the moment a tenant crosses 1,000 rows. Add bounded pagination from day one. |
| "PATCH is complicated, let's just use PUT" | PUT requires sending the full representation and invites clobbering concurrent updates. Use PATCH for partial updates. |
| "Nobody uses that undocumented behavior" | Hyrum's Law: if it's observable, someone depends on it. Treat every exposed detail as a commitment. |
| "We can just maintain two versions" | Multiple active versions multiply maintenance cost and break diamond dependencies. Prefer additive evolution. |
| "Internal APIs don't need contracts" | Internal services are still consumers. Typed contracts prevent cascading breakages across teams. |
| "Accepting the Idempotency-Key header is enough" | Storing the key atomically against the payload hash and result is the implementation. Accepting without enforcing causes silent duplicates. |
| "Our queue guarantees exactly-once delivery" | No broker guarantees exactly-once across a consumer crash — broker ack and DB write are separate systems. Design idempotent consumers. |
| "Duplicate requests are rare" | Retries spike precisely during downstream degradation — the exact moment duplicates are most likely and most expensive. |

## Red Flags

- Endpoints returning inconsistent shapes or leaking raw ORM/database entities
- Inconsistent error formats across routes or services
- Validation duplicated across internal service layers instead of enforced at boundaries
- Breaking changes to existing fields (renames, removals, type changes) without deprecation
- Unbounded list endpoints without pagination limits
- Verbs in REST resource URLs (`/api/createTask`, `/api/getUsers`)
- Third-party API responses trusted without boundary validation
- Check-then-insert (`SELECT` then `INSERT`) for idempotency instead of atomic unique constraint
- Idempotency keys derived from per-attempt UUIDs or timestamps
- Reused idempotency key with a different request body silently replaying the earlier response
- Key retention TTL shorter than the longest retry or DLQ replay window

## Verification

After designing or changing a backend API:

- [ ] Every endpoint/RPC has typed input and output schemas separate from DB entities
- [ ] Error responses follow one canonical format across all routes
- [ ] Validation happens at system boundaries only (and rejects unknown fields where appropriate)
- [ ] List endpoints enforce bounded pagination
- [ ] New fields are additive and optional (backward compatible)
- [ ] Naming conventions are consistent across endpoints, fields, and enums
- [ ] OpenAPI / `.proto` / GraphQL schema or typed contract is committed alongside the implementation
- [ ] State-changing endpoints either honour an `Idempotency-Key` atomically or are documented as unsafe to retry
- [ ] Reusing an idempotency key with a different payload fails loudly (`422`), and in-flight duplicates have an explicit policy (`409`, wait, or `202`)
- [ ] Key retention outlives the longest retry path, including dead-letter replay
