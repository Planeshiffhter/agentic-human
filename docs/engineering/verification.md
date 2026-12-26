# Engineering Verification Standards — `Planeshiffhter/agentic-human`

## Baseline Local & CI Commands
Every pull request targeting `main` MUST pass all commands below with **0 errors and 0 warnings**:

```bash
pnpm check:deps-catalog
pnpm check:test-inputs
node scripts/check-migration-numbers.mjs
pnpm --filter @multica/web exec eslint --max-warnings=0 <changed-paths>
pnpm --filter @multica/web exec tsc --noEmit
pnpm --filter @multica/web exec vitest run --reporter=json --outputFile=test-report.json <suite-paths>
node scripts/ci/verify-pr-evidence.mjs --test-report test-report.json
```

## Exact 4-Layer 100% Production Completion Checklist
No feature may be marked complete until all 4 vertical layers are implemented, wired, and verified:

1. **Layer 1 — Real Persistence, SQL Migration & Live Repositories**
   - Numbered PostgreSQL `.up.sql` / `.down.sql` migrations in `server/migrations/` using `IF NOT EXISTS` DDL and composite `(tenant_id, ...)` indexes.
   - Live PostgreSQL repository classes (`PgExecutor` / `pg.Pool`) with parameterized queries (`$1, $2, ...`), optimistic concurrency (`version`), and idempotency keys.
   - Zero volatile in-memory `Map`/array runtime adapters inside production API routes.

2. **Layer 2 — Complete Domain Logic, Real Cryptography & Resilience**
   - Standard Node/WebCrypto only: HMAC-SHA256, AES-256-GCM, SHA-256, `crypto.timingSafeEqual`. Zero FNV-1a, MD5, or toy hashes.
   - Per-tenant isolation (`tenant_id` scoping), sliding-window circuit breakers (`5` fails / `30s`), per-tenant token-bucket rate limiters (`429`), optimistic locking (`409 Conflict`), idempotency deduplication, immutable usage ledgers, server-measured latency, and CloudEvents 1.0 / SSE streaming where required.

3. **Layer 3 — Real Server-Side Auth, Validated Env Secrets & Dedicated Zod Routes**
   - Centralized fail-closed auth guard (`apps/web/lib/r11/auth-guard.ts`) resolving real credentials only (`Authorization: Bearer`, `x-api-key` via SHA-256 `lookupHash` against DB, or HMAC-verified session cookie + DB workspace membership).
   - Never trust raw `x-tenant-id`, `x-actor-id`, `x-actor-roles`, or `x-actor-permissions` headers for authentication or authorization.
   - Dedicated Zod-validated REST route per feature plus exact roadmap slug alias route; strict HTTP status codes (`400`, `401`, `403`, `409`, `429`, `200`, `201`) and `Cache-Control: no-store`.

4. **Layer 4 — Mounted Interactive App Page + Full CRUD UI + Positive/Negative Tests**
   - Accessible interactive UI components with create/read/update/delete forms wired via authenticated `fetch()` (loading, empty, error, healthy/degraded, success states) mounted in `apps/web/app/[workspaceSlug]/(dashboard)/`.
   - Comprehensive positive AND negative automated regression tests (live repo query assertions, auth fail-closed 401/403, Zod 400, conflict 409, rate-limit 429, crypto integrity, UI state transitions).

## Master Tracker Safety Rule
- NEVER write `Closes #1`, `Fixes #1`, `Resolves #1`, `Closes #2`, `Fixes #2`, or `Resolves #2` in commits or PR descriptions.
- ALWAYS reference multi-feature trackers with `Part of #<tracker> (<FEATURE_IDs>)`.

## R11 live verification

Run the [PostgreSQL and Redis suite](r11-runtime.md#reproduce-the-live-checks) alongside the default web tests. Use the [deployment and rollback procedure](r11-runtime.md#deployment-and-rollback) for the shared service and feature routes.
