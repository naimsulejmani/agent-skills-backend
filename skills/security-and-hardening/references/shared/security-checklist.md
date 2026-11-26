# Backend Security Checklist

Quick reference for backend service and API security. Use alongside the `security-and-hardening` skill.

## Table of Contents

- [Threat Modeling (Start Here)](#threat-modeling-start-here)
- [Pre-Commit Checks](#pre-commit-checks)
- [Authentication](#authentication)
- [Authorization](#authorization)
- [Input Validation](#input-validation)
- [Security Headers](#security-headers)
- [CORS Configuration](#cors-configuration)
- [Data Protection](#data-protection)
- [Dependency Security](#dependency-security)
- [AI / LLM Security](#ai--llm-security)
- [Error Handling](#error-handling)
- [OWASP Top 10 Quick Reference](#owasp-top-10-quick-reference)
- [OWASP Top 10 for LLMs Quick Reference](#owasp-top-10-for-llms-quick-reference)

## Threat Modeling (Start Here)

Before reaching for controls, spend five minutes thinking like an attacker:

- [ ] Trust boundaries mapped (HTTP/gRPC requests, file uploads, webhooks, message queues, third-party APIs, LLM output, and local values written by processes you don't control)
- [ ] Assets named (credentials, signing keys, PII, payment data, admin actions, money movement)
- [ ] STRIDE run per boundary (Spoofing, Tampering, Repudiation, Info disclosure, DoS, Elevation)
- [ ] Abuse cases written next to use cases ("how would I misuse this?")

## Pre-Commit Checks

- [ ] No secrets in code (`git diff --cached -i -G'password|secret|api_key|token' --name-only` — lists only the names of files whose staged diff matches, never the value itself; any output means review those files before committing)
- [ ] `.gitignore` covers: `.env`, `.env.local`, `*.pem`, `*.key`, `appsettings.Development.local.json`, `application-local.yml`
- [ ] `.env.example` uses placeholder values (not real secrets)

## Authentication

- [ ] Passwords hashed with Argon2id, scrypt, or bcrypt (≥12 rounds)
- [ ] Session cookies (when used): `HttpOnly`, `Secure`, `SameSite=Lax` (or `Strict`)
- [ ] Session / token expiration configured with short access-token TTL and revocable refresh tokens
- [ ] Rate limiting on login, token, and password-reset endpoints (≤10 attempts per 15 minutes, shared store across instances)
- [ ] Password reset tokens: time-limited (≤1 hour), single-use, cryptographically random, stored hashed
- [ ] JWT validation enforces algorithm allowlist (never `alg: none`), signature, `exp`, `iss`, and `aud`
- [ ] Service-to-service traffic authenticated (mTLS or short-lived signed tokens, not shared static keys)

## Authorization

- [ ] Every protected endpoint enforces authentication by default (deny-by-default middleware/filters)
- [ ] Every resource access checks tenant and ownership/role (prevents BOLA / IDOR)
- [ ] Function-level authorization checked on admin and internal endpoints (prevents BFLA)
- [ ] API keys scoped to minimum necessary permissions and stored as hashes
- [ ] Mass assignment prevented by binding to explicit input DTOs, never directly to database entities

## Input Validation

- [ ] All external input validated at system boundaries (HTTP handlers, gRPC interceptors, queue consumers)
- [ ] Validation uses allowlists (not denylists)
- [ ] String lengths, array sizes, and request body sizes capped
- [ ] Numeric ranges and enum values validated
- [ ] Email, URL, UUID, and date formats validated with strict parsers
- [ ] File uploads: MIME type allowlisted, size capped, magic bytes verified, stored outside web/app root with generated names
- [ ] SQL/NoSQL/LDAP/OS commands parameterized (never string-concatenated)
- [ ] Response `Content-Type` set explicitly (`application/json; charset=utf-8`) with `X-Content-Type-Options: nosniff`
- [ ] Redirect URLs validated against an explicit allowlist (prevent open redirect)
- [ ] Server-side URL fetches allowlisted; private/reserved IPs blocked at connection time (prevent SSRF)
- [ ] Destructive path operations (delete/move/overwrite): symlinks resolved, allowlisted root, minimum depth, ownership evidence read before the call

### Destructive Path Operations

Containment for a target named by data. Resolve first, then decide — and treat the result as a candidate, not as authorization:

```go
package storage

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

var allowedRoots = []string{"/var/lib/myapp/sessions"} // allowlist, not a pattern

func resolveDeletable(candidate, expectedOwner string) (string, error) {
	// Resolve symlinks BEFORE checking containment.
	target, err := filepath.EvalSymlinks(filepath.Clean(candidate))
	if err != nil {
		return "", fmt.Errorf("resolve target: %w", err)
	}

	inRoot := false
	for _, root := range allowedRoots {
		rel, err := filepath.Rel(root, target)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
			continue
		}
		if len(strings.Split(rel, string(filepath.Separator))) >= 1 {
			inRoot = true
			break
		}
	}
	if !inRoot {
		return "", fmt.Errorf("refusing: outside allowed roots (%s)", target)
	}

	ownerBytes, err := os.ReadFile(filepath.Join(target, ".owner"))
	if err != nil || strings.TrimSpace(string(ownerBytes)) != expectedOwner {
		return "", errors.New("refusing: unproven owner")
	}
	return target, nil
}
```

What this does not do, and must be said where the snippet is copied from:

- **The marker is self-attestation.** Anything that can write inside the root can write `.owner`. `expectedOwner` has to come from authenticated state, and the marker needs integrity protection (restrictive ownership, or a MAC) before it is authorization rather than a consistency check against a misderived target.
- **Returning a path leaves a check/use race.** Where an untrusted process can swap an ancestor between the check and the call, operate through a root-bound handle (`os.OpenRoot` in Go 1.24+, `openat2` / `O_NOFOLLOW` on Linux) or guarantee the hierarchy is immutable for the duration.

## Security Headers

```
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
Cache-Control: no-store   (on responses carrying credentials, tokens, or sensitive PII)
Referrer-Policy: no-referrer
```

## CORS Configuration

```csharp
// ASP.NET Core: explicit allowlist from configuration (recommended)
builder.Services.AddCors(options =>
{
    options.AddPolicy("ApiCors", policy =>
    {
        var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
        policy.WithOrigins(origins)
              .WithMethods("GET", "POST", "PUT", "PATCH", "DELETE")
              .WithHeaders("Content-Type", "Authorization", "Idempotency-Key")
              .AllowCredentials();
    });
});

// NEVER in production: AllowAnyOrigin() paired with sensitive APIs or credentials
```

## Data Protection

- [ ] Sensitive fields excluded from API responses via explicit response DTOs (`passwordHash`, `resetToken`, internal keys)
- [ ] Sensitive data not logged (passwords, bearer tokens, API keys, full card numbers)
- [ ] PII and secrets encrypted in transit (TLS 1.2+) and at rest (KMS-managed keys)
- [ ] Database backups encrypted and access-audited
- [ ] Personal data classified, collected against a stated purpose, and minimized
- [ ] Personal data has a retention TTL and working deletion path (including backups, caches, queues, indexes)
- [ ] Export/delete (data-subject) requests supported where required; third-party processors covered by a DPA

## Dependency Security

First locate the **installation boundary** (workspace/solution root or independent service module). Corroborate the manifest, lockfile, and CI commands; stop if competing lockfiles disagree.

| Ecosystem | Frozen / reproducible CI install | Known-advisory audit |
|---|---|---|
| C# / .NET (NuGet) | `dotnet restore --locked-mode` | `dotnet list package --vulnerable --include-transitive` |
| Java (Maven / Gradle) | `./mvnw -o` / `./gradlew --write-locks` (verify lockfile) | `osv-scanner scan source -r .` or OWASP Dependency-Check |
| Go (`go.mod` / `go.sum`) | `go mod download` (verified against `go.sum`) | `govulncheck ./...` |
| npm (`package-lock.json`) | `npm ci` | `npm audit` |
| pnpm (`pnpm-lock.yaml`) | `pnpm install --frozen-lockfile` | `pnpm audit` |
| Yarn 2+ (`yarn.lock`) | `yarn install --immutable` | `yarn npm audit -A -R` |

For an unlisted manager or version, consult its official documentation; do not substitute another manager's commands.

### Install-Script Gate (Node.js / JS / TS Services)

Never discover dependency lifecycle scripts by first executing an ordinary install on a client whose defaults have not been verified:

1. Bootstrap with dependency scripts disabled (`npm ci --ignore-scripts`, `pnpm install --frozen-lockfile --ignore-scripts`, or Yarn `enableScripts: false`), or with a documented default-deny policy (`strict-allow-scripts=true` on npm 11.18+/12+, `strictDepBuilds: true` + `pnpm approve-builds` on pnpm 10.26+/11+).
2. Inspect the exact script source and package version before approval.
3. Commit the narrowest native allow/deny policy at the installation boundary.
4. Run a clean frozen/immutable install with that policy and verify the service builds.

**Supply-chain hygiene** (advisory audits do not catch newly malicious packages):
- [ ] Authoritative lockfile committed (`packages.lock.json`, `gradle.lockfile`, `go.sum`, `package-lock.json`, etc.) and never silently rewritten in CI
- [ ] Critical/high findings triaged for reachability (`govulncheck` call-graph analysis, SAST/SCA reachability); deferrals carry a reason and review date
- [ ] Forced remediation (`npm audit fix --force` or automatic major bumps) never applied blindly; review diffs and changelogs
- [ ] Artifact checksums/signatures/provenance verified (`go.sum` + GOSUMDB, NuGet signed packages, npm provenance)
- [ ] New dependencies reviewed for ownership, maintenance, release age, transitive graph, and typosquatting

## AI / LLM Security

For any backend service that invokes an LLM (agents, RAG, summarizers, tool execution):

- [ ] Model output treated as untrusted — never into `eval`, raw SQL, shell commands, or file paths
- [ ] Prompt injection assumed; authorization and tenant boundaries enforced in code, not in the system prompt
- [ ] Secrets, cross-tenant records, and full system prompts kept out of the prompt/context window
- [ ] Tool permissions scoped to least privilege; destructive or irreversible actions require explicit confirmation
- [ ] Token, request rate, cost, and recursion/loop limits enforced per tenant/caller

## Error Handling

```java
// Spring Boot: generic RFC 7807 ProblemDetail, no internals leaked
@RestControllerAdvice
class GlobalExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(Exception.class)
    ProblemDetail handleUnexpected(Exception ex, HttpServletRequest req) {
        log.error("Unhandled error on {} {}", req.getMethod(), req.getRequestURI(), ex);
        var problem = ProblemDetail.forStatus(HttpStatus.INTERNAL_SERVER_ERROR);
        problem.setTitle("Internal Server Error");
        problem.setDetail("An unexpected error occurred.");
        return problem; // Never include ex.getMessage(), stack trace, or SQL text
    }
}
```

## OWASP Top 10 Quick Reference

Numbering follows the [OWASP Top 10:2025](https://owasp.org/Top10/2025/) (pair with the [OWASP API Security Top 10](https://owasp.org/API-Security/) for API-heavy services). Cite a category with its year (`A06:2025`), since 2021 used different numbers.

| # | Vulnerability | Prevention |
|---|---|---|
| A01 | Broken Access Control (includes BOLA/IDOR & SSRF) | AuthZ + ownership checks on every endpoint; allowlist outbound URLs and block private IPs at connect time |
| A02 | Security Misconfiguration | Deny-by-default auth, restrictive CORS, minimal container/IAM privileges, hardened defaults |
| A03 | Software Supply Chain Failures | Native dependency audits (`govulncheck`, `dotnet list --vulnerable`, `osv-scanner`, `npm audit`), lockfiles, install-script gates |
| A04 | Cryptographic Failures | TLS 1.2+, Argon2id/bcrypt, KMS/env secrets, no hardcoded keys |
| A05 | Injection | Parameterized SQL/NoSQL queries, strict boundary schema validation, no shell interpolation |
| A06 | Insecure Design | Threat modeling, abuse cases, spec-driven boundaries |
| A07 | Authentication Failures | Strong password hashing, shared-store rate limiting, strict JWT/session validation |
| A08 | Software or Data Integrity Failures | Signed container images & artifacts, webhook HMAC verification, no unsafe deserialization |
| A09 | Security Logging and Alerting Failures | Structured audit logs for auth/authz failures, alerts on anomalies, zero secrets in logs |
| A10 | Mishandling of Exceptional Conditions | Fail closed, handle every error path, return generic RFC 7807 / structured error bodies |

## OWASP Top 10 for LLMs Quick Reference

For backend services with LLM features. See the [OWASP GenAI Security Project](https://genai.owasp.org/llm-top-10/).

| ID | Risk | Prevention |
|---|---|---|
| LLM01 | Prompt Injection | Don't trust the system prompt as a boundary; enforce permissions in code |
| LLM02 | Sensitive Information Disclosure | Keep secrets/PII out of prompts; filter outputs |
| LLM03 | Supply Chain | Vet models, datasets, and plugins like any dependency |
| LLM04 | Data and Model Poisoning | Use trusted model sources, verify integrity; vet fine-tuning and RAG data |
| LLM05 | Improper Output Handling | Treat model output as untrusted; validate against a schema, parameterize, encode |
| LLM06 | Excessive Agency | Scope tool permissions; confirm destructive actions |
| LLM07 | System Prompt Leakage | Assume the system prompt can leak; put no secrets in it |
| LLM08 | Vector and Embedding Weaknesses | Partition RAG embeddings per tenant; validate documents before indexing |
| LLM09 | Misinformation | Ground answers with citations; validate critical claims; keep a human in the loop |
| LLM10 | Unbounded Consumption | Cap tokens, request rate, and loop/recursion depth |
