# Repository evaluation · R11-F67

Compare previously generated model predictions on a versioned set of failing commits and their historical repairs. Choose a shared cutoff at least as recent as the newest model training boundary accepted for this evaluation.

## Produce and verify

`node scripts/r11-swebench-eval.mjs SNAPSHOT corpus.json > results.json`

Use a pinned repository snapshot containing the historical repairs, full lower-case commit IDs and an immutable manifest. Use names made of letters, numbers, dots, dashes or underscores. The manifest has `corpus`, positive integer `version`, `cutoff` (Unix seconds), `models` (one to three unique model version names) and `cases` (one to ten). Each case contains `id`, `base`, `solution`, `path`, `tests` and a `predictions` array of commits in model order. The test must already reproduce the bug at the base. Both the repair and each prediction must be distinct direct children changing only the target self-contained module. Keep the solution hidden from the model during generation. Signed or protected input history remains the operator’s responsibility.

Open **Repository evaluation** in the R11 workspace. Enter the expected full Git commit obtained from your protected checkout, then submit the JSON file. The workspace administrator is responsible for obtaining the trusted producer output. The browser rejects mismatched targets. Both the primary route `/api/v2/r11/swebench-eval` and `/api/v2/agentic_human/continuous-repo-specific-swe-bench-eval-harness` enforce the policy on the server. Inspect the verdict and expand the receipt to review the evidence. A 201 only means the report was saved.

Use the standard workspace session or the workspace API key with `x-workspace-id`. Rotate the credential by verifying a replacement and revoking the old token. Never provide a publish credential to a candidate process. POST requires administrator rights. GET returns the 20 most recent receipts, with an optional SSE snapshot. A repeated request with the same idempotency key reuses the receipt. Changed observations with that key return 409. Retry a lost response with the same report and key. A database or ledger failure rolls both writes back. Denial or outage must stop the downstream action.

## Operational limits and rollback

The worker excludes pre-cutoff commits, reused SHAs and changed test suites, checks each repair and records per-model outcomes. Timeouts produce an inconclusive score. Use a fresh offline worker with no credentials and trusted code. The Git timestamp filter cannot prove what a model saw in training. Invoke the runner from the existing evaluation job on each version change or weekly reporting date. This change does not provision VMs, schedule a job or invoke paid model endpoints.

Receipts are immutable at the API boundary and checksummed for corruption detection. Retain the original inputs and reviewed producer logs in protected storage. If a result is disputed, suspend consumption, preserve the receipts, restore the prior service version with publishing disabled and rerun on the current commit. No additional migration or credential is required for the database tables.
