---
name: database-and-code-first-migrations
description: Models code-first relational schemas and safe, versioned database migrations across EF Core, JPA/Flyway, Prisma, Drizzle, and Go Atlas/Goose. Use when authoring or updating code-first entities and DbContexts, generating database migrations, reviewing generated migration SQL before production, configuring optimistic concurrency or explicit column types, or setting up CI migration verification.
---

# Database Modeling and Code-First Migrations

## Overview

In a **code-first** backend workflow, domain entity models and fluent schema configurations are the single source of truth for your relational model — **but generated migrations are production SQL artifacts that must be reviewed, version-controlled, and tested explicitly**. Never let an ORM auto-mutate production schemas at application startup (`EnsureCreated`, `ddl-auto: update`, `synchronize: true`).

## When to Use

- Defining or evolving code-first entities, relationships, constraints, and indexes (EF Core, JPA/Hibernate + Flyway/Liquibase, Prisma, Drizzle, Go Atlas/Goose)
- Generating a new database migration from model changes and auditing the generated SQL before committing
- Adding optimistic concurrency tokens, explicit numeric/timestamp precision, or composite indexes to entity models
- Setting up automated migration verification (apply, rollback, and re-apply) in CI against real database containers

**When NOT to use:**
- For multi-release zero-downtime column renames, drops, or legacy API sunsetting lifecycles, pair this skill with `deprecation-and-migration` (expand/contract phases).
- For diagnosing slow SQL queries with `EXPLAIN ANALYZE`, use `performance-optimization`.

## Core Rules of Code-First Backend Modeling

### 1. Code Defines the Model; Versioned Migrations Own the Database

```
Edit code-first entity / configuration
        │
        ▼
Generate explicit migration file (dotnet ef / prisma / drizzle / atlas / flyway diff)
        │
        ▼
Inspect generated SQL line by line (locks? drops? types? indexes?)
        │
        ▼
Test migration (apply + rollback + re-apply) against real DB container
        │
        ▼
Commit entity + migration together; run migrations as an explicit deploy step
```

**Forbidden in production:**
- C# EF Core: `db.Database.EnsureCreated()` or calling `db.Database.Migrate()` concurrently from N web pods at startup (use migration bundles or a dedicated single-runner job).
- Java Hibernate/JPA: `spring.jpa.hibernate.ddl-auto=update` or `create-drop` (always use `validate` in production alongside Flyway or Liquibase).
- Node.js TypeORM / Sequelize / Drizzle: `synchronize: true` or `sync({ alter: true })` in production.

### 2. Be Explicit in Entity Mapping (Never Trust ORM Defaults)

ORMs choose unsafe defaults when left unconfigured (unbounded `nvarchar(max)` / `TEXT`, `float` for money, naive timestamps without timezones, missing foreign-key indexes, implicit cascade deletes):

- **Money & precise numbers:** Always map explicit `decimal(19,4)` / `NUMERIC(19,4)` (or integer minor units like `total_cents BIGINT`) — never binary `float`/`double`.
- **Timestamps:** Always store UTC with explicit timezone type (`timestamptz` / `DateTimeOffset` / `Instant`).
- **String limits:** Declare explicit max lengths (`HasMaxLength(200)`, `@Column(length = 200)`) aligned with API validation boundaries.
- **Enums:** Persist as explicit strings or lookup tables (not fragile implicit integer ordinals that silently corrupt data when reordered).
- **Optimistic concurrency:** Add an explicit version/concurrency token (`[Timestamp]` / `IsConcurrencyToken()`, JPA `@Version`, or integer `version` column) on aggregates subject to concurrent writes.
- **Tenant & query indexes:** Declare composite indexes matching query shapes (equality columns first, then sort/range) directly in entity configuration alongside foreign-key indexes.
- **Delete behavior:** Default to `Restrict` / `NO ACTION`; enable `CASCADE` only when child lifecycle is strictly owned and bounded.

### 3. Always Audit Generated Migration SQL Before Committing

ORMs routinely generate dangerous DDL from innocent-looking code edits. Inspect the generated migration (or `dotnet ef migrations script --idempotent` / `prisma migrate diff`) for these hazards:

| Hazard in Generated SQL | Risk in Production | Fix |
|---|---|---|
| `DROP COLUMN` + `ADD COLUMN` instead of rename | **Silent data loss** | Replace with Expand/Contract multi-release migration (see `deprecation-and-migration`) |
| `ADD COLUMN ... NOT NULL` with volatile default or table rewrite | `ACCESS EXCLUSIVE` lock blocking all reads/writes | Add nullable column first, backfill in batches, add `NOT VALID` constraint, then `VALIDATE CONSTRAINT` |
| `CREATE INDEX` without `CONCURRENTLY` on large Postgres tables | Blocks all writes while building index | Edit migration to use `CREATE INDEX CONCURRENTLY` (outside transaction block) |
| Missing `down` / rollback script or destructive `down` | Unreversible release | Write and test explicit down/compensating SQL |
| Foreign key added without an index on the referencing column | Full table scans on parent deletes and joins | Add explicit index on every FK column |

### 4. Never Edit an Already-Applied Migration

Once a migration has merged to `main` or executed in staging/production, treat it as **immutable**. Editing a past migration breaks checksums (Flyway/Liquibase), creates drift between environments, and fails silently on already-migrated databases. Always create a **new forward migration** to correct a mistake.

### 5. Separate Reference Seed Data from Dev Fixtures

- **Reference / lookup seed data** (roles, currencies, countries): idempotent (`ON CONFLICT DO NOTHING` / `MERGE`), versioned via migrations or explicit idempotent startup seeders.
- **Test / demo fixtures:** live strictly in test suites or dev-only scripts — never inside production migrations.

### 6. Run Migrations Outside Web Startup and Verify in CI

- Execute migrations via a dedicated CI/CD release step (EF Core Migration Bundle `efbundle`, Flyway/Liquibase CLI job, `prisma migrate deploy`, `goose up`, or a Kubernetes pre-deploy Job) **before** rolling out new application pods.
- Keep migrations **N-1 compatible** so previous replicas continue running cleanly while the new code rolls out (see `deprecation-and-migration`).
- In CI, run migrations against a clean Testcontainers PostgreSQL/SQL Server/MySQL instance: verify clean apply, rollback/re-apply where supported, and ORM schema validation (`ddl-auto=validate` / EF model snapshot consistency check).

Worked code-first implementations across C# (EF Core), Java (JPA + Flyway), Go (`goose`/`atlas` + `sqlc`), and TypeScript (Prisma / Drizzle) live in [references/code-first-patterns.md](references/code-first-patterns.md).

## See Also

- Worked code-first entity & migration patterns (C#, Java, Go, TypeScript): [references/code-first-patterns.md](references/code-first-patterns.md)
- Zero-downtime Expand/Contract column renames & drops: `deprecation-and-migration`
- Query plans (`EXPLAIN ANALYZE`) and indexing strategy: `performance-optimization`
- Transactional Outbox & Inbox table design: `background-jobs-and-workers`

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "`ddl-auto: update` / `EnsureCreated` is faster than writing migrations" | Auto-DDL silently drops columns, skips custom indexes, fails under multi-replica startup races, and leaves zero audit trail or rollback path. |
| "EF Core / Prisma generated the migration automatically, no need to read the SQL" | ORMs frequently turn a property rename into `DROP` + `ADD` (wiping production data) or emit locking `CREATE INDEX` statements. Always inspect the SQL. |
| "I'll just tweak yesterday's migration since it's small" | Once applied anywhere, editing history breaks Flyway/Liquibase checksums and leaves staging/prod permanently drifted. Write a new forward migration. |
| "Running `MigrateAsync()` on app startup is fine" | Four pods booting simultaneously race on DDL locks, crash-loop health probes, and violate least-privilege DB credentials (app runtime should not own DDL rights). |
| "We'll add optimistic concurrency and explicit lengths later" | Fixing unbounded strings or silent lost-update races after millions of rows exist requires costly locking migrations. Declare them in the entity config on day one. |

## Red Flags

- `ddl-auto: update`, `synchronize: true`, or `EnsureCreated()` enabled outside local throwaway tests
- Application runtime DB user granted `OWNER` / `DDL` privileges instead of separate migration credentials
- Generated migration committed without checking for destructive `DROP` statements, table locks, or `CONCURRENTLY`
- Editing or deleting an already-merged migration file instead of adding a new forward migration
- Financial columns mapped to `float`/`double` or timestamps stored without timezone (`timestamp` instead of `timestamptz`)
- Entities exposed directly as HTTP request/response DTOs (mass assignment and contract coupling)
- Missing CI verification of migrations against a real database engine

## Verification

Before merging any code-first entity or migration change:

- [ ] Code-first entity maps explicit column types, lengths, UTC timestamps, constraints, indexes, and concurrency tokens
- [ ] Explicit versioned migration file was generated and committed alongside the entity change (no auto-DDL in prod)
- [ ] Generated SQL was inspected for silent drops, locking `NOT NULL` writes, missing `CONCURRENTLY`, and missing FK indexes
- [ ] No previously merged migration was modified in place
- [ ] Migration is N-1 backward compatible with the currently deployed application version
- [ ] Migration runs cleanly in CI against a real database container (plus ORM schema validation / snapshot check)
- [ ] Migrations run as a dedicated deployment step with separate credentials rather than racing inside web pod startup
