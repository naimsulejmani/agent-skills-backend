# Code-First Entity and Migration Patterns

Worked code-first modeling and migration workflows across C# (EF Core), Java (Spring Data JPA + Flyway), Go (domain schema + Goose/Atlas + `sqlc`), and TypeScript (Prisma / Drizzle).

## C# (.NET — EF Core Code-First Fluent Configuration & Migration Bundles)

Keep entity constraints explicit via `IEntityTypeConfiguration<T>` instead of relying on ORM defaults:

```csharp
public sealed class Invoice
{
    public Guid Id { get; private set; }
    public Guid TenantId { get; private set; }
    public string InvoiceNumber { get; private set; } = string.Empty;
    public decimal TotalAmount { get; private set; }
    public InvoiceStatus Status { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public uint Version { get; private set; } // PostgreSQL xmin or explicit concurrency token
}

public sealed class InvoiceConfiguration : IEntityTypeConfiguration<Invoice>
{
    public void Configure(EntityTypeBuilder<Invoice> builder)
    {
        builder.ToTable("invoices");
        builder.HasKey(x => x.Id);

        builder.Property(x => x.InvoiceNumber).HasMaxLength(64).IsRequired();
        builder.Property(x => x.TotalAmount).HasPrecision(19, 4).IsRequired();
        builder.Property(x => x.Status).HasConversion<string>().HasMaxLength(32).IsRequired();
        builder.Property(x => x.CreatedAt).HasColumnType("timestamptz").IsRequired();
        builder.Property(x => x.Version).IsRowVersion(); // Optimistic concurrency guard

        // Composite index matching list query shape (equality first, then sort)
        builder.HasIndex(x => new { x.TenantId, x.CreatedAt })
               .HasDatabaseName("idx_invoices_tenant_created")
               .IsDescending(false, true);

        builder.HasIndex(x => new { x.TenantId, x.InvoiceNumber }).IsUnique();
    }
}
```

**Code-first EF Core CLI workflow:**

```bash
# 1. Generate migration from model changes
dotnet ef migrations add AddInvoicesTable --project src/Infrastructure --startup-project src/Api

# 2. Always inspect the exact idempotent SQL before committing or deploying
dotnet ef migrations script --idempotent --project src/Infrastructure --startup-project src/Api -o review.sql

# 3. Verify no pending unmigrated model drift in CI (EF Core 8+)
dotnet ef migrations has-pending-model-changes --project src/Infrastructure --startup-project src/Api

# 4. Build standalone executable migration bundle for dedicated CI/CD release step (never web startup)
dotnet ef migrations bundle --self-contained -r linux-x64 -o ./efbundle
```

## Java (Spring Boot — JPA Entities + `ddl-auto: validate` + Flyway)

Define code-first JPA entities, enforce `ddl-auto: validate` so Hibernate verifies entity-to-table parity on startup without mutating schemas, and version DDL explicitly via Flyway (or Liquibase):

```java
@Entity
@Table(
    name = "invoices",
    indexes = @Index(name = "idx_invoices_tenant_created", columnList = "tenant_id, created_at DESC")
)
public class InvoiceEntity {
    @Id
    private UUID id;

    @Column(name = "tenant_id", nullable = false)
    private UUID tenantId;

    @Column(name = "total_amount", nullable = false, precision = 19, scale = 4)
    private BigDecimal totalAmount;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private InvoiceStatus status;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Version
    private long version; // Optimistic locking prevents lost updates
}
```

```yaml
# application-prod.yml — validate parity, never auto-mutate schema
spring:
  jpa:
    hibernate:
      ddl-auto: validate
  flyway:
    enabled: true
    baseline-on-migrate: false
    out-of-order: false
```

```sql
-- db/migration/V20261127_01__create_invoices.sql
CREATE TABLE invoices (
    id            UUID           PRIMARY KEY,
    tenant_id     UUID           NOT NULL,
    total_amount  NUMERIC(19, 4) NOT NULL,
    status        VARCHAR(32)    NOT NULL,
    created_at    TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    version       BIGINT         NOT NULL DEFAULT 0
);

CREATE INDEX idx_invoices_tenant_created ON invoices (tenant_id, created_at DESC);
```

## Go (Versioned SQL Migrations with Goose / Atlas + Type-Safe `sqlc`)

In Go backends, pair declarative/versioned migrations (`goose` or `atlas`) with `sqlc` so Go structs and repository methods are generated directly from verified SQL schemas and queries:

```sql
-- migrations/2026112701_create_invoices.sql
-- +goose Up
CREATE TABLE invoices (
    id           UUID           PRIMARY KEY,
    tenant_id    UUID           NOT NULL,
    total_cents  BIGINT         NOT NULL CHECK (total_cents >= 0),
    status       TEXT           NOT NULL,
    created_at   TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    version      BIGINT         NOT NULL DEFAULT 1
);
CREATE INDEX idx_invoices_tenant_created ON invoices (tenant_id, created_at DESC);

-- +goose Down
DROP TABLE IF EXISTS invoices;
```

```bash
# Rehearse up -> down -> up against an ephemeral test database in CI
goose -dir migrations postgres "$TEST_DATABASE_URL" up
goose -dir migrations postgres "$TEST_DATABASE_URL" down
goose -dir migrations postgres "$TEST_DATABASE_URL" up
sqlc generate && git diff --exit-code internal/db/
```

## TypeScript / JavaScript (Drizzle ORM / Prisma Code-First Migrations)

```typescript
// Drizzle code-first schema (src/db/schema/invoices.ts)
import { pgTable, uuid, bigint, varchar, timestamp, index, integer } from 'drizzle-orm/pg-core';

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 32 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    version: integer('version').default(1).notNull(),
  },
  (t) => [index('idx_invoices_tenant_created').on(t.tenantId, t.createdAt)],
);
```

```bash
# Generate SQL migration from TypeScript schema, inspect it, then apply in release job
npx drizzle-kit generate --name add_invoices
# (or Prisma: npx prisma migrate dev --create-only --name add_invoices)
# Production deploy step (never `db push` in production):
npx drizzle-kit migrate   # or: npx prisma migrate deploy
```

## Zero-Lock PostgreSQL Index & Constraint Snippets

When adding a non-null constraint or index to a large production table, edit the generated migration SQL so it never acquires a long `ACCESS EXCLUSIVE` lock:

```sql
-- 1. Build index without blocking writes (must run outside an explicit BEGIN/COMMIT block)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_status_failed
    ON invoices (tenant_id, created_at DESC)
    WHERE status = 'FAILED';

-- 2. Add constraint safely in two steps (instant metadata lock, then non-blocking validation scan)
ALTER TABLE invoices ADD CONSTRAINT chk_total_non_negative CHECK (total_cents >= 0) NOT VALID;
ALTER TABLE invoices VALIDATE CONSTRAINT chk_total_non_negative;
```
