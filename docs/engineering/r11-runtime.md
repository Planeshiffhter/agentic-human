# R11 deployment and verification

The foundation supplies the catalog, shared handlers, workbenches and database health probe. Each feature PR adds two route entry points and a contract suite. The build checks for both `route.ts` files. The overview enables a workbench link only for a pair included in the deployed build. Rebuild after adding or removing routes. This check establishes route availability only. A feature owner must separately test behavior and provider access.

## Service configuration

| Key | Configuration |
| --- | --- |
| `DATABASE_URL` | Use a dedicated PostgreSQL web login with no superuser or BYPASSRLS privileges. Keep the migration owner and Go service credentials separate. Require TLS in production. |
| `R11_REDIS_URL` | Use an isolated Redis service with TLS and authentication. Permit the scripts and commands in `apps/web/lib/r11/admission.ts`. Reserve memory for admission state. |
| `R11_SIGNING_SECRET` | Load at least 32 random characters from a secret manager. The existing `ENCRYPTION_KEY` is accepted for compatibility. Rotate all replicas together and expire old sessions. Preserve access to any encrypted data across rotation. |
| `REMOTE_API_URL` | Set the trusted Go API origin for browser session verification via `/api/me`. The public API origin is the configured fallback. Preserve the browser origin and host through the reverse proxy. |

Give the web login SELECT on the required columns of `personal_access_token`, `workspace` and `member`. The membership and workspace locks also require UPDATE on at least one column of each locked table. Grant it narrowly. Allow CRUD on the installed state tables and INSERT on the usage ledgers. Keep ledger updates and deletes out of the web role. Grant the Go teardown service DELETE and the required read privileges for the R11 tables. Keep secrets server-side.

## Request lifecycle

Both URL families use the Next.js Node runtime. Browser mutations carry the selected workspace UUID in `X-Workspace-ID` and use same-origin credentials. Disable cross-origin credentialed requests. A personal access token with multiple workspace memberships needs an explicit workspace. Only the configured backend receives the native session cookie.

After verifying credentials, role and quota, a request locks the workspace and membership, sets its transaction-local workspace ID and serializes the supplied POST retry key. Writes and charges commit together. Request failures roll back both. Reuse a key only with the same payload. Batches 12–16 prefer the HTTP key over a body or derived key.

Each workspace and feature has 60 tokens with one restored each second. Five recorded failures in 30 seconds open the circuit. Delay a retry after HTTP 429. Investigate Redis, PostgreSQL and the circuit state after HTTP 503. Never log credentials or raw request bodies.

## Deployment and rollback

1. Fetch the latest base, confirm migration numbers, back up the database and rehearse recovery. Drain old writers that do not set the workspace ID.
2. Run the Go migrations as the schema owner. Migrations 756–771 create 80 state tables and 16 ledgers. Migrations 772–867 each create one index concurrently. Migration 868 forces row security. Rerun interrupted builds through the migration runner, then inspect invalid indexes.
3. Apply grants and deploy compatible Go and Next.js revisions together. Probe `/api/v2/r11/health` for database connectivity. Separately check Redis, a real mutation, token expiry and both URL families.
4. Confirm two-tenant isolation, member removal, retry accounting, stale updates and rollback on a failed ledger insert. Exercise the workbench in two browsers. Track latency, pool use, rejections and dependency failures per revision.
5. For rollback, stop R11 traffic and drain requests first. Roll back to a compatible application revision while keeping policies and data. Rehearse paired down migrations only on an isolated restore. Dropping state tables destroys feature data. Preserve isolation while serving traffic.

## Reproduce the live checks

Use disposable PostgreSQL 16 and Redis services. Set `DATABASE_URL` to an isolated test owner that can create temporary roles. Set `R11_REDIS_URL` to the test Redis service. The suite creates random test fixtures and an unprivileged role.

```bash
(cd server && go run ./cmd/migrate up && go test ./cmd/migrate ./internal/migrations)
export R11_INTEGRATION_DATABASE_URL="$DATABASE_URL"
pnpm --filter @multica/web exec vitest run --config test/vitest.r11.config.ts
pnpm --filter @multica/web exec next typegen
pnpm --filter @multica/web exec tsc --noEmit
pnpm --filter @multica/web exec eslint --max-warnings=0 lib/r11 features/r11-prod integration app/api/v2/r11
pnpm --filter @multica/web exec vitest run --reporter=json --outputFile=/tmp/r11.json lib/r11 features/r11-prod config/runtime-urls.test.ts proxy.test.ts
node scripts/ci/verify-pr-evidence.mjs --test-report /tmp/r11.json
```

These checks cover the shared runtime, all 96 policy registrations and representative operations. Each feature owner must add positive and negative integration, provider and browser evidence for the actual product workflow.
