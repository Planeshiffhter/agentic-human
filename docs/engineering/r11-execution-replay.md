# R11 execution replay

Part of #1 (R11-F04).

The daemon records a receipt for each new issue-task message in the same transaction that stores the message. A retry reuses the message UUID and leaves one receipt. Private chat transcripts stay outside workspace replay. The workspace history contains a sequence number, an event category, time, identifiers and a SHA-256 digest of the serialized, redacted task message. It contains no raw tool arguments, output or reasoning. Operators can append a separate human annotation. They cannot change an event or submit a daemon receipt.

## Run and verify

1. Follow [the shared runtime instructions](r11-runtime.md). Apply migrations 869 and 870 before starting the new writer. Use a dedicated web login with SELECT and INSERT only on the replay table. The Go login needs the same privileges, plus DELETE for workspace teardown. Neither service should own the table or have BYPASSRLS.
2. Sign in as the owner of a disposable workspace, open the R11 catalog, then open Execution Replay. Submit an annotation with a run ID. Refresh and open the receipt. Add an issue-task message through the daemon and confirm its source digest without exposing message content. Chat tasks deliberately have no workspace-wide receipt.
3. Verify the primary endpoint `/api/v2/r11/execution-replay` and the alias `/api/v2/agentic_human/agent-execution-replay-audit-trail`. Use the workspace header and an authenticated session. Only operators, administrators and owners may read or append.
4. GET returns the newest 50 events. Supply the returned `next` value as `before` to read older events. The server checks each digest and its predecessor before returning that page. A broken chain returns 409. Request `text/event-stream` for a CloudEvents snapshot. Reconnect for another snapshot. The daemon also broadcasts new task messages over the existing authenticated task channel after commit.
5. POST requires an Idempotency-Key and a version 1 annotation with `runId` and `stepSummary`. Include `expectedVersion` to bind an annotation to the observed head. An exact retry returns 200. A different payload under the same actor and key or a stale head returns 409. History rejects PATCH and DELETE with 405. Correct a mistake with another annotation.

## Recovery and limits

A transaction-scoped workspace lock serializes receipt creation. The database assigns the sequence, previous checksum, timestamp and new digest. Server restarts require no reconstruction. The hash chain detects inconsistent rows. It cannot establish authenticity against a database owner able to replace the whole history. Keep independent, access-controlled backups and verify an exported head against a trusted snapshot during incident response.

Before enabling a writer, inspect any experimental rows from before migration 870. Archive and reconcile unchained data offline. Never silently convert a caller-supplied digest into trusted history. If validation fails, stop writes, preserve the affected rows and investigate the first divergent sequence. Drain both application writers before rolling back. Retain the trigger while live traffic exists. Rehearse paired down scripts on an isolated restore. Rotate the shared session secret as described in the runtime guide. Rotation does not alter the content digests.

## Regression checks

Use an isolated PostgreSQL 16 database and Redis 7, as in the shared runtime guide. Run the daemon handler tests, both migration suites, the R11 integration spec, the batch and workbench tests and the two Playwright replay specs. A clean release includes the CI build and a signed-in browser recording. Automated receipts report observed daemon metadata. An operator-supplied source span or confidence is a human annotation. No model inference or external webhook delivery is implied by a receipt.
