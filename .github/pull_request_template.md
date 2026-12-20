## Summary
- **Tracker Reference:** `Part of #<ISSUE_NUM> (<FEATURE_IDs>)` *(NEVER use `Closes #`, `Fixes #`, or `Resolves #` on master tracker issues #1 or #2)*
- **Scope:** Describe the exact 4-layer production changes in this PR.

## Acceptance Evidence
| Feature ID | Layer 1 (SQL/PG Repo) | Layer 2 (Domain/Crypto) | Layer 3 (Auth/Zod Routes) | Layer 4 (Mounted UI/Tests) |
|---|---|---|---|---|
| `R11-FXX` | Migration + PG repo | Real crypto + isolation | Dedicated + slug alias routes | Mounted page + pos/neg tests |

## Negative-Case / Before-Fix Proof
- Document concrete failing/rejected scenarios verified by automated tests (e.g., 401 on spoofed headers, 403 on cross-tenant/insufficient role, 400 on invalid Zod payload or cyclic DAG, 409 on stale `expectedVersion`, 429 on rate-limit/budget exhaustion).

## Verification Commands & Results
```bash
pnpm check:deps-catalog
pnpm check:test-inputs
node scripts/check-migration-numbers.mjs
pnpm --filter @multica/web exec eslint --max-warnings=0 <paths>
pnpm --filter @multica/web exec tsc --noEmit
pnpm --filter @multica/web exec vitest run --reporter=json --outputFile=test-report.json <suites>
node scripts/ci/verify-pr-evidence.mjs --test-report test-report.json
```

## Checklist (Keep PR in Draft until ALL 8 items are checked)
- [ ] Uses `Part of #<tracker>` (no `Closes`/`Fixes`/`Resolves` on master trackers).
- [ ] Layer 1: Numbered SQL migration + live PostgreSQL repository (zero in-memory runtime adapters).
- [ ] Layer 2: Real cryptography (SHA-256/HMAC-SHA256/AES-256-GCM/timingSafeEqual), per-tenant isolation, idempotency, and optimistic locking.
- [ ] Layer 3: Centralized fail-closed auth guard + validated env secrets + dedicated Zod-validated routes (no spoofable headers).
- [ ] Layer 4: Interactive CRUD UI mounted in the Next.js App Router + positive and negative regression tests.
- [ ] Formatter, ESLint (`--max-warnings=0`), and strict TypeScript check pass with 0 errors.
- [ ] Full automated test suite passes with 0 failures and 0 skipped tests (`verify-pr-evidence.mjs --test-report` PASSED).
- [ ] Honest Feature-by-Feature Completion & Gap Report attached with 0 remaining code-level gaps.
