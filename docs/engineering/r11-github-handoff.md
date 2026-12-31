# R11-F06 signed delivery

The version 1 protocol creates a **new branch** in an explicitly configured recipient repository. Its commit contains the context in its message, which is visible to readers of that repository. The tree matches the selected recipient base exactly. Share only non-secret context approved for that audience.

## Setup

Use the server secret manager for `R11_GITHUB_HANDOFF`, a JSON object with workspace (UUID), sourceRepo and targetRepo (exact GitHub owner/repository names), token (read source commits and create recipient Git refs) and key (at least 32 characters of random HMAC secret material). Share the verification key only with the trusted recipient. Neither credential is sent to the browser. Grant access only to the intended repository pair.

Use the form in the cross-repository workbench as an administrator. The source commit and recipient base must be full 40-character commit IDs. The two endpoints are `/api/v2/r11/cross-repo-handoff` and `/api/v2/agentic_human/cross-repo-context-handoff-bus`. Both run against migration 757. Unversioned RRF queries retain their previous behavior.

1. POST a version 1 intent with forge github, sourceRepo, targetRepo, sourceSha, targetBase and summary. Provide an Idempotency-Key. A signed queued row is committed before any external I/O.
2. PATCH with the same key, schemaVersion 1, action deliver, the returned id and expectedVersion 1. The service verifies the initiating user, workspace, signed envelope and configured repository pair. It only creates a branch named r11/handoff- followed by the delivery digest.
3. Check the recipient's Git ref, parent, tree, signed message and transfer identity. A mismatched commit fails closed. Only verified delivery records usage. Use the receipt commit ID and verifyRecipient in handoff-forge.ts with the expected envelope to independently check a received message. Read-back proves delivery to GitHub. It does not prove human review.
4. An ambiguous response leaves a durable queued row. Retry with identical inputs. A conflicting remote branch is never overwritten or deleted. Cancel stops the client request. A branch already created may remain. Confirm its contents before any manual cleanup.

## Operations

Drain pending deliveries before rotating the HMAC key. Replace the installation token and revoke its predecessor. For rollback, stop new delivery requests and reconcile queued records against their branch refs first. Preserve the state rows and usage ledger. No branch is merged automatically.

The PostgreSQL and Redis suite intercepts only GitHub HTTP traffic. It simulates loss of the reply to branch creation, substitution of a different message and two simultaneous retries. A separately provisioned pair of repositories and issuer credentials are required for a live delivery trial.
