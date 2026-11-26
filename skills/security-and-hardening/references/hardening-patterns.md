# Backend Hardening Patterns

Code patterns and decision aids for the `security-and-hardening` skill across C#, Java, Go, TypeScript, and JavaScript. Open the section you need when you reach that code — it is not meant to be read top to bottom.

Shared checklists (threat modeling, pre-commit checks, headers, CORS, multi-ecosystem dependency security, and OWASP tables) live in `../references/shared/security-checklist.md`.

## OWASP Top 10 Prevention Patterns

These are prevention patterns, not a ranking. For numbering, see `../references/shared/security-checklist.md#owasp-top-10-quick-reference`.

### Injection

**C# (Npgsql / EF Core):**

```csharp
// BAD: SQL injection via string interpolation
var sql = $"SELECT id, email FROM users WHERE id = '{userId}'";

// GOOD: Parameterized query (EF Core FormattableString parameterizes automatically)
var user = await db.Users
    .FromSql($"SELECT id, email FROM users WHERE id = {userId}")
    .SingleOrDefaultAsync(ct);

// GOOD: ADO.NET / Npgsql explicit parameter
await using var cmd = new NpgsqlCommand("SELECT id, email FROM users WHERE id = @id", conn);
cmd.Parameters.AddWithValue("id", userId);
```

### Broken Authentication

**Java (Spring Security — Argon2id / BCrypt password hashing):**

```java
// Use Argon2id (preferred) or BCrypt with work factor >= 12
PasswordEncoder encoder = Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();

String storedHash = encoder.encode(rawPassword);
boolean matches = encoder.matches(submittedPassword, storedHash);
```

**TypeScript (Hardened session cookie configuration):**

```typescript
const SESSION_SECRET = process.env.SESSION_SECRET; // From env/secret manager, never source
if (!SESSION_SECRET) throw new Error('SESSION_SECRET not configured');

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000,
  },
}));
```

### Output Encoding and Content Safety

**Go (API content safety + safe HTML template rendering for emails/reports):**

```go
// API responses: always declare Content-Type and nosniff so responses are never MIME-sniffed
w.Header().Set("Content-Type", "application/json; charset=utf-8")
w.Header().Set("X-Content-Type-Options", "nosniff")

// Server-generated HTML (emails, PDFs): use html/template (auto-escapes by context), never text/template
tmpl := template.Must(template.New("invite").Parse("<p>Invited by {{.SenderName}}</p>"))
_ = tmpl.Execute(&buf, struct{ SenderName string }{SenderName: untrustedInput})
```

### Broken Access Control

**C# (ASP.NET Core — enforce tenant and object-level ownership, not just authentication):**

```csharp
app.MapPatch("/api/tasks/{id:guid}", [Authorize] async (
    Guid id,
    UpdateTaskRequest request,
    ClaimsPrincipal user,
    ITaskService taskService,
    CancellationToken ct) =>
{
    var callerId = user.GetRequiredUserId();
    var task = await taskService.FindByIdAsync(id, ct);
    if (task is null) return Results.NotFound(new ApiError("NOT_FOUND", "Task not found"));

    // Verify object-level ownership (prevents BOLA / IDOR)
    if (task.OwnerId != callerId)
    {
        return Results.Json(
            new ApiError("FORBIDDEN", "Not authorized to modify this task"),
            statusCode: StatusCodes.Status403Forbidden);
    }

    var updated = await taskService.UpdateAsync(id, request, ct);
    return Results.Ok(updated);
});
```

### Security Misconfiguration

**Java (Spring Security — hardened headers and explicit CORS allowlist):**

```java
@Bean
SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
    return http
        .cors(Customizer.withDefaults())
        .headers(headers -> headers
            .contentTypeOptions(Customizer.withDefaults()) // X-Content-Type-Options: nosniff
            .frameOptions(FrameOptionsConfig::deny)        // X-Frame-Options: DENY
            .httpStrictTransportSecurity(hsts -> hsts.includeSubDomains(true).maxAgeInSeconds(31536000))
            .contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'none'; frame-ancestors 'none'"))
        )
        .authorizeHttpRequests(auth -> auth
            .requestMatchers("/health/live", "/health/ready").permitAll()
            .anyRequest().authenticated()
        )
        .build();
}
```

### Sensitive Data Exposure

**JavaScript (Explicit response DTO allowlist — never spread raw DB records):**

```javascript
// GOOD: Allowlist public fields explicitly so newly added DB columns never leak
export function toPublicUser(userRecord) {
  return {
    id: userRecord.id,
    displayName: userRecord.displayName,
    createdAt: userRecord.createdAt,
  };
}

// Load secrets from environment / secret manager
const stripeKey = process.env.STRIPE_API_KEY;
if (!stripeKey) throw new Error('STRIPE_API_KEY not configured');
```

### Server-Side Request Forgery (SSRF)

Any time the server fetches a URL influenced by external input — webhooks, import-from-URL, document proxies — an attacker can target internal services or cloud metadata (`169.254.169.254`). Pre-validating DNS before calling `fetch` still leaves a DNS-rebinding TOCTOU gap; validate and pin the resolved IP **at dial time** and forbid redirects.

**Go (Connection-time IP validation via `net.Dialer.Control`):**

```go
func newSafeWebhookClient(allowedHosts map[string]bool) *http.Client {
	dialer := &net.Dialer{
		Timeout: 5 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			ip, err := netip.ParseAddr(host)
			if err != nil {
				return err
			}
			// Reject loopback, private, link-local (169.254.169.254), multicast, unspecified
			if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
				return fmt.Errorf("blocked non-public IP %s", ip)
			}
			return nil
		},
	}

	return &http.Client{
		Timeout:   10 * time.Second,
		Transport: &http.Transport{DialContext: dialer.DialContext},
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse // Never follow redirects automatically
		},
	}
}
```

Pair the safe transport with an explicit `https` scheme and hostname allowlist check before calling `client.Do(req)`.

## Input Validation Patterns

### Schema Validation at Boundaries

**TypeScript (Zod at API boundary):**

```typescript
import { z } from 'zod';

const CreateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  dueDate: z.string().datetime().optional(),
}).strict(); // Reject unknown properties (prevents mass assignment)

app.post('/api/tasks', async (req, res) => {
  const parsed = CreateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid input',
        details: parsed.error.flatten(),
      },
    });
  }
  const task = await taskService.create(parsed.data);
  return res.status(201).json(task);
});
```

### File Upload Safety

**Go (Content sniffing + size cap — never trust client `Content-Type` or filename extension):**

```go
const maxUploadBytes = 5 << 20 // 5 MiB

var allowedMIME = map[string]bool{
	"image/jpeg":      true,
	"image/png":       true,
	"application/pdf": true,
}

func validateUpload(r io.Reader) ([]byte, string, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxUploadBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) > maxUploadBytes {
		return nil, "", errors.New("file exceeds 5 MiB limit")
	}
	detected := http.DetectContentType(data) // Inspects magic bytes, not file extension
	if !allowedMIME[detected] {
		return nil, "", fmt.Errorf("disallowed media type: %s", detected)
	}
	return data, detected, nil
}
```

### Destructive Operations on Derived Paths

A delete, move, or overwrite is only as safe as the value naming its target. Trust follows who *wrote* that value, not which channel delivered it: a job payload or another process's command line is as attacker-controlled as an HTTP parameter.

Before a destructive call, require all three: the resolved target sits under an **allowlisted root** (after resolving symlinks); it is at least one level **below** that root; and it carries **ownership evidence read before the operation**. On refusal, log the rejected target and stop — never fall back to a broader default path. Worked example in `../references/shared/security-checklist.md#destructive-path-operations`.

Two limits: a marker inside the tree is self-attestation (anything that can write inside the root can forge it, so protect it with restrictive permissions or a MAC and verify against authenticated state), and resolving a path then operating on its string name leaves a check/use race wherever another process can swap an ancestor (use root-bound descriptors like `os.OpenRoot` or `openat2` on shared volumes).

## Dependency Audit Triage

```
The native dependency audit reports a vulnerability
├── Severity: critical or high
│   ├── Is the vulnerable code reachable in runtime, build, test, or deploy paths?
│   │   ├── YES --> Fix immediately (upgrade, patch, or replace)
│   │   └── NO (confirmed unreachable) --> Schedule fix, not a release blocker
│   └── Is a patched version available?
│       ├── YES --> Upgrade and re-run test suite
│       └── NO --> Apply mitigation/workaround or record timed exception with review date
├── Severity: moderate
│   ├── Reachable in production? --> Fix in next release cycle
│   └── Dev/test-only? --> Track in backlog
└── Severity: low
    └── Fix during routine dependency updates
```

## Rate Limiting

**JavaScript (Redis-backed sliding window limiter — shared across all service instances):**

```javascript
// Process-local memory limiters multiply by instance count behind a load balancer.
// Always back auth and public API rate limits with a shared store (Redis/Valkey).
import { RateLimiterRedis } from 'rate-limiter-flexible';

const authLimiter = new RateLimiterRedis({
  storeClient: redisClient,
  keyPrefix: 'rl:auth',
  points: 10,        // 10 attempts
  duration: 15 * 60, // per 15 minutes across all instances
});

export async function rateLimitAuth(req, res, next) {
  try {
    await authLimiter.consume(req.ip);
    next();
  } catch {
    res.setHeader('Retry-After', '900');
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
  }
}
```

## Secrets Management

```
Secret hygiene:
  ├── .env.example   → Committed (placeholder values only)
  ├── .env           → NOT committed (local dev secrets)
  └── Prod secrets   → Secret manager / KMS injected at runtime
```

**Always check before committing:**
```bash
# Check for accidentally staged secrets — prints only the names of files whose
# staged diff matches, so the raw value never lands in terminal output or agent
# tool logs. Any output means review those files before committing.
git diff --cached -i -G'password|secret|api_key|token' --name-only
```

**If a secret is ever committed, rotate it immediately.** Deleting the line or rewriting history is not enough — revoke and reissue the credential first, then purge history.

## Data Classification

| Class | Examples | Handling |
|---|---|---|
| **Non-personal** | Aggregates, anonymized counts | Standard handling |
| **Personal (PII)** | Name, email, IP, device/user IDs | Minimize, access-control, include in export/delete |
| **Sensitive** | Health, finance, location, biometrics, gov IDs, minors | Explicit legal basis, strict access control, encryption + audit logs |

## LLM Output Handling

**TypeScript (Treat LLM output strictly as untrusted data):**

```typescript
// BAD: Executing model-generated SQL or shell commands directly
const sql = await llm.generate(`Write SQL for: ${userQuestion}`);
await db.query(sql);

// GOOD: Parse defensively, validate against an allowlisted tool schema, execute typed handler
const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('lookup_order'), orderId: z.string().uuid() }),
  z.object({ action: z.literal('list_open_tickets'), limit: z.number().int().min(1).max(20) }),
]);

const parsed = ActionSchema.safeParse(JSON.parse(await llm.replyJson(userMessage)));
if (!parsed.success) {
  throw new ValidationError('Unexpected model output');
}
await executeAllowlistedAction(callerContext, parsed.data); // AuthZ enforced in code
```
