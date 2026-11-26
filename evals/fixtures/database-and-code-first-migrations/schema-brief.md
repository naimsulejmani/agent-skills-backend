# Code-First Billing Schema Brief

A team is adding a new `Payments` module in ASP.NET Core (EF Core) and PostgreSQL:
- Currently `Program.cs` calls `dbContext.Database.Migrate()` on startup across 6 pods.
- `Amount` is mapped as `double`, `Currency` has no max length, and `Status` is stored as an unconfigured enum ordinal.
- A developer edited an already-merged migration file from last week to add a `NOT NULL` column `TaxCode` with no default.
- Another PR renamed `CustomerRef` to `AccountRef` and EF Core generated `DropColumn("CustomerRef")` + `AddColumn("AccountRef")`.

Task: Identify every hazard and specify the correct code-first entity modeling and migration workflow.
