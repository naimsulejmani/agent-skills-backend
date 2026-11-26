---
name: security-and-hardening
description: Hardens backend services and APIs against vulnerabilities. Use when auditing an input handler or endpoint for vulnerabilities, when handling user input, authentication, authorization, data storage, or external integrations, or when checking a login flow or API is safe against the OWASP Top Ten. Use when building any backend feature that accepts untrusted data, manages tokens or session cookies, or interacts with third-party services. Use when auditing dependencies for known vulnerabilities, triaging package-manager audit findings, or assessing supply-chain risk in a new package. Use when personal data or privacy compliance (GDPR, CCPA) is involved.
---

# Security and Hardening

## Overview

Security-first development practices for backend services and APIs. Treat every external input as hostile, every secret as sacred, and every authorization check as mandatory. Security isn't a phase — it's a constraint on every line of code that touches untrusted payloads, identity, data storage, or external systems.

## When to Use

- Building any endpoint, RPC handler, or queue consumer that accepts external input
- Implementing authentication, token verification, or resource authorization
- Storing or transmitting credentials, tokens, or sensitive PII
- Integrating with external APIs, webhooks, or callbacks
- Adding file uploads, dynamic path handling, or server-side URL fetches
- Handling payment, financial, or regulated data

## Process: Threat Model First

Controls bolted on without a threat model are guesses. Before hardening, spend five minutes thinking like an attacker:

1. **Map the trust boundaries.** Where does untrusted data cross into your service? HTTP/gRPC requests, query parameters, headers, file uploads, webhooks, third-party APIs, message queues, and **LLM output** — plus local values that look internal because the OS handed them to you: another process's command line or environment, filenames on a shared volume, a path in a job payload. Trust follows who *wrote* a value, not which channel delivered it. Every boundary is attack surface.
2. **Name the assets.** What's worth stealing or breaking? Credentials, signing keys, PII, payment data, admin actions, money movement.
3. **Run STRIDE over each boundary** — a quick lens, not a ceremony:

| Threat | Ask | Typical mitigation |
|---|---|---|
| **S**poofing | Can someone impersonate a user or service? | Authentication, mTLS, HMAC webhook verification |
| **T**ampering | Can data be altered in transit or at rest? | Integrity checks, parameterized queries, TLS |
| **R**epudiation | Can an action be denied later? | Structured audit logging of security events |
| **I**nformation disclosure | Can data leak? | Encryption, response DTO allowlists, generic errors |
| **D**enial of service | Can it be overwhelmed? | Rate limiting, payload/query caps, timeouts |
| **E**levation of privilege | Can a user gain rights they shouldn't? | Object- and function-level authorization, least privilege |

4. **Write abuse cases next to use cases.** For each feature, ask "how would I misuse this?" — then make that your first test.

If you can't name the trust boundaries for a feature, you're not ready to secure it. This is OWASP **A06:2025 Insecure Design** — most breaches begin in design, not code.

## The Three-Tier Boundary System

### Always Do (No Exceptions)

- **Validate all external input** at the system boundary (HTTP handlers, gRPC interceptors, queue consumers)
- **Parameterize all database queries** — never concatenate user input into SQL, NoSQL, LDAP, or shell commands
- **Enforce explicit `Content-Type` and encode output** whenever returning data that could be rendered or interpreted
- **Use TLS (HTTPS)** for all external and sensitive internal traffic
- **Hash passwords** with Argon2id, scrypt, or bcrypt (≥12 rounds) — never store plaintext or fast hashes (MD5/SHA-256)
- **Set hardened HTTP security headers** (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` on sensitive responses)
- **Use `HttpOnly`, `Secure`, `SameSite=Lax|Strict` cookies** when using cookie-based sessions
- **Run the ecosystem's native vulnerability audit** against the committed lockfile before every release

### Ask First (Requires Human Approval)

- Adding new authentication flows, token formats, or changing auth logic
- Storing new categories of sensitive data (PII, payment info, credentials)
- Adding new external service integrations or outbound egress rules
- Changing CORS or reverse-proxy trust configuration
- Adding file upload or server-side URL fetch handlers
- Modifying rate limiting, throttling, or quota enforcement
- Granting elevated IAM/RBAC permissions or service account roles

### Never Do

- **Never commit secrets** to version control (API keys, passwords, signing keys, certificates)
- **Never log sensitive data** (passwords, tokens, API keys, full credit card numbers, raw auth headers)
- **Never rely on client-side validation** or API gateway presence alone as your only security boundary
- **Never disable TLS verification or security headers** for convenience
- **Never pass untrusted input to `eval()`, dynamic SQL, shell execution, or unsafe deserializers**
- **Never bind HTTP request bodies directly to database ORM entities** (mass assignment)
- **Never expose stack traces, SQL errors, or internal hostnames** in API error responses

## Hardening Controls

The rules below are the workflow; worked implementations across C#, Java, Go, TypeScript, and JavaScript live in [references/hardening-patterns.md](references/hardening-patterns.md). Open the section you need when you reach that code, not before.

### Injection, output safety, and access control

- Parameterize every query. Never build SQL, NoSQL, or shell commands from input strings.
- Enforce explicit `Content-Type: application/json; charset=utf-8` with `X-Content-Type-Options: nosniff`; if the service generates HTML (emails, PDFs, SSR), use auto-escaping templates or an allowlist HTML sanitizer.
- Check **authorization** on every request, not just authentication: verify both object-level ownership/tenant scope (BOLA / IDOR) and function-level role/permission (BFLA) (A01:2025).

Patterns: [Injection](references/hardening-patterns.md#injection), [Output encoding and content safety](references/hardening-patterns.md#output-encoding-and-content-safety), [Access control](references/hardening-patterns.md#broken-access-control).

### Authentication and sessions

- Hash passwords with Argon2id, scrypt, or bcrypt (≥12 rounds). Load signing and session secrets from environment variables or a secret manager, never from source code.
- Validate JWTs strictly (pinned algorithm allowlist, signature, `exp`, `iss`, `aud`). When issuing session cookies, set `HttpOnly`, `Secure`, `SameSite=Lax|Strict`, and a bounded lifetime.

Pattern: [Authentication](references/hardening-patterns.md#broken-authentication).

### Headers, CORS, and responses

- Apply security headers globally in middleware (`HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'`).
- Restrict CORS to an explicit origin allowlist from configuration. Never `*` with credentials.
- Project database records into explicit response DTOs so sensitive columns (`passwordHash`, `resetToken`, internal flags) can never leak. Return generic error bodies; keep details in structured server logs.

Patterns: [Misconfiguration](references/hardening-patterns.md#security-misconfiguration), [Sensitive data exposure](references/hardening-patterns.md#sensitive-data-exposure).

### Input validation and uploads

- Validate at the boundary with an allowlist schema (shape, string lengths, numeric ranges, enums, formats). Reject with `422` (or `400`) and structured details; downstream services consume only validated DTOs.
- Uploads: allowlist MIME types, cap file size, verify magic bytes, strip metadata, and store with generated keys outside executable paths.

Patterns: [Schema validation](references/hardening-patterns.md#schema-validation-at-boundaries), [File upload](references/hardening-patterns.md#file-upload-safety).

### Server-side fetches (SSRF)

Any URL the caller influences — webhooks, import-from-URL, document fetchers — can be aimed at internal services or cloud metadata (`169.254.169.254`). Allowlist scheme and host, forbid redirects, and validate resolved IPs **at connection time** (via a custom dialer / transport) so DNS rebinding cannot bypass a pre-check.

Pattern: [SSRF](references/hardening-patterns.md#server-side-request-forgery-ssrf).

### Destructive operations on derived paths

A delete, move, or overwrite is only as safe as the value naming its target, and trust follows who *wrote* that value, not which channel delivered it: a job payload or another process's command line is as attacker-controlled as an HTTP parameter. Before the call, require all three: the resolved target (symlinks resolved) sits under an **allowlisted root**; it is at least one level **below** that root; and it carries **ownership evidence read before the operation**. On refusal, log the rejected target and stop; never fall back to a broader default path.

Limits (marker self-attestation, check/use races): [Destructive paths](references/hardening-patterns.md#destructive-operations-on-derived-paths). Worked code: `references/shared/security-checklist.md`.

### Rate limiting

Limit the API generally and auth endpoints strictly (e.g. 10 attempts per 15 minutes). Once more than one service instance serves traffic, in-memory counters silently become `max × instances`: back the limiter with a shared store (Redis/Valkey or gateway rate limiter).

Pattern: [Rate limiting](references/hardening-patterns.md#rate-limiting).

### Secrets

Secrets come from the environment or a secrets manager (Vault, AWS Secrets Manager, Azure Key Vault, GCP Secret Manager). `.env.example` is committed with placeholders; real `.env*` files, local override configs, and key material are gitignored; scan the staged diff before committing. **A secret that reaches a remote is compromised the moment it lands: rotate it first, then purge history.**

Pattern: [Secrets management](references/hardening-patterns.md#secrets-management).

### Dependencies and supply chain

1. **Locate the installation boundary and lockfile.** Corroborate manifest, lockfile (`packages.lock.json`, `gradle.lockfile`, `go.sum`, `package-lock.json`, `pnpm-lock.yaml`), and CI commands; stop on competing or inconsistent lockfiles.
2. **Block unreviewed install scripts** (for Node.js / JS / TS services, bootstrap with scripts disabled or strict default-deny policies before approving specific builds).
3. **Run the native audit against the committed lockfile before every release** (`dotnet list package --vulnerable --include-transitive`, `govulncheck ./...`, `osv-scanner scan source -r .`, `npm audit`). Triage critical/high findings by **reachability** and fix availability. Never apply forced blind upgrades; review changelogs and test each bump. Document every deferral with a reason and a review date.
4. **Audits only match known advisories.** Review new dependencies and lockfile diffs for ownership, maintenance, provenance/signatures, transitive bloat, and typosquatting (A03:2025, LLM03).

Triage decision tree: [Dependency audit triage](references/hardening-patterns.md#dependency-audit-triage). Ecosystem matrix: `references/shared/security-checklist.md`.

### Personal data and privacy

Hardening asks "can an attacker read it?" Privacy asks "should *we* hold it at all, and for how long?" Treat personal data as a liability to minimize:

- **Classify fields as you add them** (non-personal, PII, sensitive) so retention and erasure can locate them.
- **Collect only against a stated purpose** and keep PII out of logs, metrics, and traces (see `observability-and-instrumentation`).
- **Set retention TTLs up front and build a working deletion path** covering primary tables, caches, queues, search indexes, and backups.
- **Support data-subject rights** (GDPR, CCPA: export, correction, erasure) and verify consent + DPAs before sending PII to third-party APIs or LLM vendors.

Classification table: [Data classification](references/hardening-patterns.md#data-classification).

### AI / LLM features

Calling an LLM from a backend service adds a distinct attack surface; map it to the [OWASP Top 10 for LLM Applications (2025)](https://genai.owasp.org/llm-top-10/):

- **Model output is untrusted input** (LLM05). Never pass it to `eval`, raw SQL, a shell, or file paths; parse defensively and validate against a strict allowlist schema.
- **Prompts can be hijacked** (LLM01). Untrusted text in context can carry instructions; enforce authorization and tenant isolation in backend code, never in the system prompt.
- **Keep secrets, cross-tenant data, and full system prompts out of the prompt window** (LLM02, LLM07); scope tool permissions and confirm destructive actions (LLM06); enforce token, rate, and recursion caps (LLM10); partition RAG indexes per tenant (LLM08).

Pattern: [LLM output handling](references/hardening-patterns.md#llm-output-handling).

## Review Checklist

Before sign-off, walk `references/shared/security-checklist.md`: it covers threat modeling, authN/authZ, input validation, data protection, headers/CORS, multi-ecosystem dependency security, AI/LLM security, error handling, and OWASP tables.

## Common Rationalizations

| Rationalization | Reality |
|---|---|
| "This is an internal microservice, security doesn't matter" | Lateral movement exploits weak internal services. Enforce authN, authZ, and input validation inside the perimeter too. |
| "We'll add security later" | Retrofitting authZ, tenant isolation, and secret hygiene is 10x harder than building them in. |
| "The API gateway handles authentication" | Gateways verify identity, not object-level ownership (BOLA). Services must enforce authorization themselves. |
| "The ORM handles SQL injection" | Raw query escape hatches, dynamic `ORDER BY`, and string-interpolated fragments still inject. Parameterize everything. |
| "It's just a prototype" | Prototypes become production services. Security habits start on day one. |
| "Threat modeling is overkill here" | Five minutes of "how would I abuse this endpoint?" prevents design flaws no middleware can patch later. |
| "It's just LLM output, it's only text" | That text can carry SQL, shell arguments, or unauthorized tool calls. Treat it like untrusted user input. |
| "The audit passed, so the dependency is safe" | Audits only match known CVEs; they don't catch typosquats or malicious postinstall scripts. |
| "Collect it now, we might need it later" | Data you don't store can't be breached or mis-deleted. Minimize from day one. |

## Red Flags

- User input interpolated into SQL, NoSQL, LDAP, or shell commands
- Destructive filesystem operations guarded only by string checks without symlink resolution and root allowlisting
- Secrets in source code, config files, logs, or commit history
- Endpoints checking authentication without checking tenant/resource ownership (BOLA/IDOR)
- Wildcard CORS (`*`) with credentials, or missing `Content-Type` / `nosniff` headers
- No rate limiting on auth endpoints, or in-memory rate limiting across multiple instances
- Stack traces, SQL queries, or internal hostnames returned in HTTP error payloads
- Dependencies with reachable critical/high CVEs, missing lockfiles, or unreviewed install scripts
- Outbound server-side fetches of user-supplied URLs without connection-time IP pinning (SSRF)
- LLM output passed directly into SQL, shell commands, or unvalidated tool execution
- Personal data stored with no stated purpose, retention TTL, or end-to-end deletion path

## Verification

After implementing security-relevant backend code:

- [ ] Native dependency audit has no unmitigated reachable critical/high findings and lockfiles are frozen in CI
- [ ] No secrets in source code, staged diff, or git history
- [ ] All external input validated against strict boundary schemas (never bound directly to DB entities)
- [ ] Destructive filesystem operations resolve symlinks and verify allowlisted root, minimum depth, and ownership
- [ ] Both authentication and object/function-level authorization are verified by tests (including negative 401/403 cases)
- [ ] Security headers verified on live responses (e.g. `curl -sI https://...`)
- [ ] Error responses return generic structured bodies with no stack traces or SQL leaks
- [ ] Rate limiting is active on auth endpoints and backed by a shared store in multi-instance deployments
- [ ] Outbound URL fetches enforce scheme/host allowlists and connection-time IP checks (no SSRF)
- [ ] LLM/model output is schema-validated against allowlisted actions before execution (if AI features present)
- [ ] Personal data is classified, minimized, and has working retention/deletion/export paths
