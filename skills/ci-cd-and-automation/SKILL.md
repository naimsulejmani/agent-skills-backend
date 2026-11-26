---
name: ci-cd-and-automation
description: Automates backend CI/CD pipeline setup. Use when setting up or modifying backend build, test, container, and deployment pipelines. Use when you need to automate quality gates, configure database integration tests in CI, validate OpenAPI/Protobuf contracts, or establish staged deployment and rollback strategies.
---

# CI/CD and Automation

## Overview

Automate quality gates so that no backend change reaches production without passing static analysis, compilation/type checks, unit and database integration tests, contract checks, security audits, and container builds. CI/CD enforces every other skill on every change.

**Shift Left:** Catch problems as early in the pipeline as possible. Static analysis before unit tests, unit tests before database integration tests, staging before production.

**Faster is Safer:** Smaller batches and frequent releases reduce blast radius. A deployment with 3 commits is far easier to diagnose and revert than one with 30.

## When to Use

- Setting up a new backend service's CI pipeline
- Adding or modifying automated quality gates (lint, SAST, CVE, contract diff, migration check)
- Configuring database/Testcontainers integration jobs in CI
- Configuring container builds, staging deploys, canary rollouts, or rollbacks
- Debugging failing CI runs

## The Backend Quality Gate Pipeline

Every change passes these gates before merge:

```
Pull Request Opened
    │
    ▼
┌─────────────────────┐
│   LINT / FORMAT     │  golangci-lint, dotnet format, checkstyle, eslint
│   ↓ pass            │
│   COMPILE / TYPES   │  dotnet build -warnaserror, go vet, javac, tsc --noEmit
│   ↓ pass            │
│   UNIT TESTS        │  dotnet test, ./gradlew test, go test -race, vitest
│   ↓ pass            │
│   CONTRACT CHECK    │  spectral lint openapi.yaml / buf breaking
│   ↓ pass            │
│   INTEGRATION / DB  │  Postgres service / Testcontainers + code-first migration check
│   ↓ pass            │
│   SONARQUBE & DUP   │  SonarQube Quality Gate (0 bugs/vulns, <3% dup, ≥80% new cov)
│   ↓ pass            │
│   SECURITY & SCA    │  semgrep, gitleaks --redact, osv-scanner / govulncheck
│   ↓ pass            │
│   CONTAINER BUILD   │  docker build + Trivy image scan
└─────────────────────┘
    │
    ▼
  Ready for review
```

**No gate can be skipped.** Fix failing checks instead of disabling rules or skipping tests.

## GitHub Actions Configuration

### Basic Backend CI (Go Example — Adapt to .NET, Java, or Node.js)

```yaml
# .github/workflows/ci.yml
name: CI

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6

      - uses: actions/setup-go@v5
        with:
          go-version-file: go.mod
          cache: true

      - name: Lint
        uses: golangci/golangci-lint-action@v7

      - name: Vet and Unit Tests (with race detector)
        run: |
          go vet ./...
          go test -race -coverprofile=coverage.out ./...

      - name: Build binary
        run: go build ./cmd/api

      - name: Vulnerability audit
        run: |
          go install golang.org/x/vuln/cmd/govulncheck@latest
          govulncheck ./...
```

**Equivalent core commands by backend stack:**

| Stack | Install (locked) | Build & Static Check | Unit Tests | CVE Audit |
|---|---|---|---|---|
| **C# / .NET** | `dotnet restore --locked-mode` | `dotnet build -warnaserror --no-restore` | `dotnet test --no-build` | `dotnet list package --vulnerable --include-transitive` |
| **Java (Gradle)** | `./gradlew dependencies` | `./gradlew compileJava checkstyleMain` | `./gradlew test` | `osv-scanner scan source -r .` |
| **Go** | `go mod download` | `go vet ./... && golangci-lint run` | `go test -race ./...` | `govulncheck ./...` |
| **Node (TS/JS)** | `npm ci` | `npm run lint && npx tsc --noEmit` | `npm test -- --coverage` | `npm audit --audit-level=high` |

### Database Integration & Migration Check

```yaml
  integration:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_DB: testdb
          POSTGRES_USER: ci_user
          POSTGRES_PASSWORD: ${{ secrets.CI_DB_PASSWORD }}
        ports:
          - 5432:5432
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5

    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: '9.0.x'
      - run: dotnet restore --locked-mode
      - name: Apply and verify database migrations
        run: dotnet ef database update --project src/Api
        env:
          ConnectionStrings__Default: Host=localhost;Port=5432;Database=testdb;Username=ci_user;Password=${{ secrets.CI_DB_PASSWORD }}
      - name: Integration tests
        run: dotnet test tests/Api.IntegrationTests --no-restore
        env:
          ConnectionStrings__Default: Host=localhost;Port=5432;Database=testdb;Username=ci_user;Password=${{ secrets.CI_DB_PASSWORD }}
```

> **Note:** Even for ephemeral CI test databases, pass credentials via Secrets rather than hardcoding literals.

### SonarQube / SonarCloud Quality Gate & Duplication Check

Run SonarQube with `fetch-depth: 0` (full git history so New Code / PR blame works) and `sonar.qualitygate.wait=true` so failing gates block merge automatically:

| Stack | Coverage Artifact | Scanner Command |
|---|---|---|
| **C# / .NET** | OpenCover / Cobertura XML | `dotnet sonarscanner begin ...` → `dotnet build` → `dotnet test` → `dotnet sonarscanner end` |
| **Java (Gradle / Maven)** | JaCoCo XML (`jacocoTestReport`) | `./gradlew test jacocoTestReport sonar -Dsonar.qualitygate.wait=true` |
| **Go** | `go test -coverprofile=coverage.out ./...` | `sonar-scanner -Dsonar.go.coverage.reportPaths=coverage.out -Dsonar.qualitygate.wait=true` |
| **Node (TS/JS)** | `lcov.info` (`vitest --coverage`) | `sonar-scanner -Dsonar.javascript.lcov.reportPaths=coverage/lcov.info -Dsonar.qualitygate.wait=true` |

```yaml
  sonarqube:
    runs-on: ubuntu-latest
    needs: [quality]
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0 # Required for accurate New Code & blame detection
      - name: SonarQube Scan & Quality Gate
        uses: SonarSource/sonarqube-scan-action@v5
        env:
          SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
          SONAR_HOST_URL: ${{ vars.SONAR_HOST_URL }}
        with:
          args: >
            -Dsonar.qualitygate.wait=true
            -Dsonar.qualitygate.timeout=300
```

If SonarQube is not yet provisioned, enforce code duplication in CI immediately with `npx jscpd --threshold 3 --exitCode 1 src/`.

### Container Build & Image Vulnerability Scan

```yaml
  container:
    runs-on: ubuntu-latest
    needs: [quality, integration]
    steps:
      - uses: actions/checkout@v6
      - name: Build OCI image
        run: docker build -t service:${{ github.sha }} .
      - name: Scan image for critical/high OS & library CVEs
        uses: aquasecurity/trivy-action@0.30.0
        with:
          image-ref: service:${{ github.sha }}
          severity: CRITICAL,HIGH
          exit-code: '1'
          ignore-unfixed: true
```

## Feeding CI Failures Back to Agents

```
CI fails → Copy the exact failing job log → Feed to the agent:
"CI failed in the integration job with: [exact error].
Reproduce locally, fix the root cause, and verify before pushing."
```

## Deployment Strategies

### Feature Flags

Feature flags decouple deployment from release — ship dark code to production, canary for 1% → 10% → 100%, and roll back in seconds without redeploying:

```go
// Go: Decouple deploy from release with a server-side feature flag
if s.flags.IsEnabled(ctx, "v2-invoice-pricing", tenantID) {
	return s.priceOrderV2(ctx, order)
}
return s.priceOrderV1(ctx, order)
```

Every flag gets an owner and removal deadline so flags don't rot into dead branches.

### Staged Rollouts & Rollback Plan

```
PR merged to main
    │
    ▼
  Staging deploy (auto) + smoke & contract tests
    │
    ▼
  Production canary (5% traffic) → monitor error rate & p95 latency (15+ min)
    │
    ├── Degradation detected → Automatic or one-command rollback
    └── Healthy → Promote to 100%
```

Every deployment must be reversible via an immutable image tag or digest:

```yaml
# Manual Kubernetes / container rollback workflow
name: Rollback
on:
  workflow_dispatch:
    inputs:
      revision:
        description: 'Target deployment revision (leave empty for previous)'
        required: false

jobs:
  rollback:
    runs-on: ubuntu-latest
    steps:
      - name: Rollback deployment
        env:
          REVISION: ${{ inputs.revision }}
        run: |
          # Pass inputs via env, never interpolate directly into shell commands.
          if [ -n "$REVISION" ]; then
            kubectl rollout undo deployment/orders-api --to-revision="$REVISION"
          else
            kubectl rollout undo deployment/orders-api
          fi
          kubectl rollout status deployment/orders-api --timeout=180s
```

## Environment Management

```
.env.example        → Committed (placeholder keys only)
.env                → NOT committed (local dev)
CI secrets          → GitHub Secrets / OIDC workload identity (no long-lived cloud keys)
Production secrets  → Secrets Manager / Vault / Key Vault injected at runtime
```

## Automation Beyond CI

- **Dependabot / Renovate:** Group minor/patch updates for `nuget`, `maven`/`gradle`, `gomod`, `npm`, and `docker` on a weekly cadence.
- **Branch protection:** Require green CI checks, at least 1 approval, and forbid force-pushes to `main`.
- **Build Cop:** Assign rotation ownership so broken `main` builds are fixed or reverted immediately.

## CI Optimization

When CI exceeds 10 minutes:
1. **Cache build toolchains** (NuGet packages, Gradle/Maven caches, Go build/mod cache, npm cache, Docker layer cache).
2. **Parallelize independent jobs** (lint, unit tests, contract lint, SAST run concurrently).
3. **Path filters** for monorepos (build/test affected services only).
4. **Separate slow suites** (nightly load tests and full mutation scans run on schedule, not blocking fast PRs).

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "CI is too slow" | Parallelize and cache — never disable checks. A 5-minute pipeline prevents multi-hour outages. |
| "This change is trivial, skip CI" | Trivial config or SQL tweaks break production. Let CI run. |
| "The integration test is flaky, just re-run" | Flaky tests hide concurrency bugs and DB isolation leaks. Fix the flakiness. |
| "We'll set up rollback later" | The worst time to write a rollback script is during an active P1 incident. |

## Red Flags

- No automated CI pipeline or unrequired merge checks
- Database migrations never exercised in CI before production
- Hardcoded credentials or production secrets exposed to PR workflows
- Deployments using mutable `:latest` image tags instead of immutable digests/SHAs
- No documented or tested rollback procedure
- Tests skipped or linters disabled to turn CI green

## Verification

After setting up or modifying CI/CD:

- [ ] Quality gates cover lint, compile/types, unit tests, DB integration, contract check, and security/CVE audit
- [ ] Pipeline runs on every PR and push to `main` and blocks merge on failure
- [ ] Secrets come from a secret manager or OIDC federation, never hardcoded in YAML or source
- [ ] Deployment uses immutable artifacts and has a tested rollback command
- [ ] PR pipeline stays fast (< 10 minutes) via caching and parallel jobs
