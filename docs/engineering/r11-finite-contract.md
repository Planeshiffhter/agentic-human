# Bounded contract verification

R11-F66 checks every assignment in a finite integer model. A proof covers precisely the submitted variables, inclusive bounds, assumptions and invariants. The revision names the caller's source snapshot. This checker cannot establish that a program implements the model. Review the mapping to source before attaching the receipt to a pull request.

## Contract

POST JSON to `/api/v2/r11/formal-verification` or `/api/v2/agentic_human/formal-contract-property-based-verification-node` with a unique Idempotency-Key, X-Workspace-ID and authenticated member credentials. For example, use the following contract with the full revision of the code under review.

```json
{
  "schemaVersion": 1,
  "repoSlug": "team/ledger",
  "prNumber": 15,
  "revision": "0123456789abcdef0123456789abcdef01234567",
  "variables": [
    {"name":"balance","min":0,"max":10},
    {"name":"debit","min":0,"max":10}
  ],
  "assumptions":[{"name":"funds","left":["debit"],"relation":"<=","right":["balance"]}],
  "invariants":[{"name":"available","left":["balance","debit","-"],"relation":">=","right":[0]}]
}
```

The first variable advances fastest. The example visits 121 assignments, evaluates 66 matching cases and proves the property in that domain. Removing the guard produces the first failure at balance 0 and debit 1. Save the JSON receipt and load the original contract to reproduce it. A changed input requires a fresh key. GET returns recent records, with an SSE snapshot when Accept is text/event-stream. PATCH and DELETE are refused. Results from the older caller-scored format are excluded.

Expressions are postfix integer stacks. Allowed constants and endpoints run from −1,000,000 to 1,000,000. Use variable names, +, -, *, min and max. Compare with =, !=, <, <=, > or >=. Computation uses exact integers. Inputs are limited to six variables, eight assumptions, eight invariants, 31 tokens per expression and 32 KiB. The server executes no user code.

## Interpreting receipts

Only `proved` with a non-null proof digest is a pass. HTTP 201 means a record was saved. A counterexample contains the original input, failing relation and exact decimal operands. Reject timeout, case_limit, empty_domain and any malformed or missing receipt. A model can request up to 60 seconds, but this synchronous service caps solver work at four seconds to fit the transaction deadline. The default is 2.5 seconds or 100,000 assignments, with a hard cap of 250,000. The checker yields every 128 assignments and checks cancellation. Never increase the bounds merely to suppress an inconclusive result.

To recompute the digest use `canonicalChecksum` in `apps/web/lib/r11/crypto.ts` on the object containing solver, tenantId, contract, cases, qualifying, checks, verdict and counterexample. Timing values are excluded. Check both the digest and the source revision. A checksum detects changes but cannot authenticate a publisher.

## Operations

Use the role, database, Redis and secret rotation procedure in [the runtime guide](r11-runtime.md). Migrations 769, 850, 855 and 868 provide the tenant state, indexes and forced row policies. Restrict the verifier table to SELECT and INSERT for the service account. Preserve authorized workspace teardown through a separate owner role. Revoke temporary access tokens after a run. Replays and reads consume zero new verification units. The usage row and receipt share one transaction. On a lost response, retry the original body and key. After an interrupted run, reload before trying again.

Monitor timeouts, conflicts, failed writes and the ratio of matching inputs to total cases. Reject corrupted receipts and investigate from backups. To roll back, block both routes, revert the application and keep the ledger and existing records for audit. Never downgrade the shared Batch 14 schema to roll back this feature.

Run the Batch 14 tests and real service suite in `apps/web/integration/r11.spec.ts` with disposable PostgreSQL and Redis. Run `pnpm exec playwright test e2e/r11-finite-contract.spec.ts` against an authenticated test deployment. Check the positive result, saved receipt, failed input, exhausted budget, access loss and recovery.
