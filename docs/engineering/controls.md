# Engineering Controls Inventory — `Planeshiffhter/agentic-human`

## In-Repository Automated Controls
1. **PR Evidence & Diff Validator (`scripts/ci/verify-pr-evidence.mjs`)**: Fails closed on missing PR template sections, unchecked checklist items, master-tracker auto-close keywords (`Closes/Fixes/Resolves`), missing negative-case proof, skipped/focused tests (`it.skip`, `test.skip`, `describe.skip`, `it.only`, `test.only`), `continue-on-error: true`, unresolved `TODO`/`FIXME` in added source lines, spoofable identity/role headers in API routes, non-cryptographic placeholder hashes, and missing/empty/failing/skipped JSON test reports.
2. **Two-Job Verification Gate (`.github/workflows/agentic-human-verification-gate.yml`)**: Read-only `pull_request` + `push` (`main`) + `workflow_dispatch` workflow using pinned commit-SHA Actions, `persist-credentials: false`, `step-security/harden-runner` (`egress-policy: audit`), Job 1 (`Agentic-Human Policy`), and Job 2 (`Agentic-Human Verification Gate`) failing closed if Policy fails.
3. **Centralized Fail-Closed Auth Guard (`apps/web/lib/r11/auth-guard.ts`)**: Enforces real API key (SHA-256 `lookupHash` DB lookup) or HMAC-verified session + DB workspace membership, 401/403 fail-closed responses, tenant mismatch protection, RBAC role enforcement, and `Cache-Control: no-store`.
4. **Repository Ownership (`CODEOWNERS`)**: Protects `.github/workflows/`, `scripts/ci/`, `ci/`, `docs/engineering/`, `apps/web/lib/r11/`, `AGENTS.md`, and `CONTRIBUTING.md`.
5. **Migration & Monorepo Guards**: `scripts/check-migration-numbers.mjs`, `pnpm check:deps-catalog`, and `pnpm check:test-inputs`.

## Host-Side Activation Commands (Run Locally with `gh auth login`)
```bash
# 1. Apply branch protection / ruleset to main
bash ci/protect-main.sh Planeshiffhter/agentic-human

# 2. Install or update the standing engineering guide issue
bash ci/install-standing-guide.sh Planeshiffhter/agentic-human
```
