# Patch race · R11-F42

For a P0 bug, compare exactly three model-generated candidate commits against the pinned failing test from their common parent. This is a selection step. A human or a separate approved merge job controls application of the winning commit.

## Produce and verify

`node scripts/r11-patch-racing.mjs BASE_SHA src/math.mjs src/math.test.mjs SHA_A SHA_B SHA_C > race.json`

Each candidate must be a different direct child of BASE_SHA changing only the named module by 1–250 inserted or deleted lines. Maintain the model-to-commit mapping in your job metadata. Choose a self-contained UTF-8 ES module with a colocated node:test suite. The producer reads Git blobs without a checkout, verifies that the base fails, then runs three copies of the exact same tests in independent temporary directories. A passing candidate must run the same test count and digest. Fewer changed lines rank first and the lexically smaller SHA breaks a tie. Incomplete or timed-out runs produce no winner.

Open **Patch race** in the R11 workspace. Enter the expected full Git commit obtained from your protected checkout, then submit the JSON file. The workspace administrator is responsible for obtaining the trusted producer output. The browser rejects mismatched targets. Both the primary route `/api/v2/r11/patch-racing` and `/api/v2/agentic_human/speculative-parallel-patch-racing` enforce the policy on the server. Inspect the verdict and expand the receipt to review the evidence. A 201 only means the report was saved.

Use the standard workspace session or the workspace API key with `x-workspace-id`. Rotate the credential by verifying a replacement and revoking the old token. Never provide a publish credential to a candidate process. POST requires administrator rights. GET returns the 20 most recent receipts, with an optional SSE snapshot. A repeated request with the same idempotency key reuses the receipt. Changed observations with that key return 409. Retry a lost response with the same report and key. A database or ledger failure rolls both writes back. Denial or outage must stop the downstream action.

## Operational limits and rollback

Use an offline, disposable CI worker with no secrets or access to host services. Only use trusted code. The temporary directories, 96 MiB V8 old-space cap, read restrictions and five-second deadline are safeguards inside the worker. They do not provide hostile-code isolation. The deployment must provision that boundary. This PR consumes existing commits. It does not purchase model calls, measure model uplift, or create microVMs.

Receipts are immutable at the API boundary and checksummed for corruption detection. Retain the original inputs and reviewed producer logs in protected storage. If a result is disputed, suspend consumption, preserve the receipts, restore the prior service version with publishing disabled and rerun on the current commit. No additional migration or credential is required for the database tables.
