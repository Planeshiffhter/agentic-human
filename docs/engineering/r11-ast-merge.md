# Structural merge · R11-F58

Merge a change to one self-contained JavaScript module at a time. The two tips must have one unambiguous common base. Attach the report to the left revision. The other two commits and the SHA-256 of each input are in the receipt.

## Produce and verify

`node scripts/r11-ast-merge.mjs BASE LEFT RIGHT src/math.mjs src/math.test.mjs candidate.mjs > merge.json`

Choose the three full hashes from a protected checkout. The producer compares TypeScript compiler syntax trees for named top-level functions and single-variable declarations. Changes are applied only when one side is unchanged or both agree. Reordered declarations, parse errors, unsupported constructs or simultaneous changes to the same declaration go to a reviewer. Comments are part of each declaration. The pinned node:test file runs before a candidate is written. Review the JSON even when the command exits nonzero. Compare the accepted digest to the new file before applying it. The command refuses to overwrite an existing file.

Open **Structural merge** in the R11 workspace. Enter the expected full Git commit obtained from your protected checkout, then submit the JSON file. The workspace administrator is responsible for obtaining the trusted producer output. The browser rejects mismatched targets. Both the primary route `/api/v2/r11/ast-merge` and `/api/v2/agentic_human/ast-aware-semantic-conflict-resolver` enforce the policy on the server. Inspect the verdict and expand the receipt to review the evidence. A 201 only means the report was saved.

Use the standard workspace session or the workspace API key with `x-workspace-id`. Rotate the credential by verifying a replacement and revoking the old token. Never provide a publish credential to a candidate process. POST requires administrator rights. GET returns the 20 most recent receipts, with an optional SSE snapshot. A repeated request with the same idempotency key reuses the receipt. Changed observations with that key return 409. Retry a lost response with the same report and key. A database or ledger failure rolls both writes back. Denial or outage must stop the downstream action.

## Operational limits and rollback

Use a disposable, offline worker without secrets, with the same trust assumptions as the patch race. The worker uses a five-second deadline. This conservative profile leaves multi-file changes, unsupported syntax and uncertain semantics for manual review. A passing suite is evidence for the checked behavior only. Measure automatic resolution on a representative repository before using an 85% planning target.

Receipts are immutable at the API boundary and checksummed for corruption detection. Retain the original inputs and reviewed producer logs in protected storage. If a result is disputed, suspend consumption, preserve the receipts, restore the prior service version with publishing disabled and rerun on the current commit. No additional migration or credential is required for the database tables.
