# Checking a connected-app approval

Only the existing authenticated human decision flow signs a grant. The connected-app runner checks permissions, matches the approved arguments and account, and consumes a durable receipt before external execution. Once reserved, a grant stays spent even if the provider's reply is lost. Reconcile any ambiguous result before requesting a new approval.

## Local gRPC check

Set `R11_APPROVAL_SOCKET` to an absolute socket path in a private directory owned by the API service account, with directory mode 0700. Connected apps must already be configured. The listener uses a Unix socket with mode 0600. An empty setting leaves the optional listener off. An unavailable check must be treated as a denial. The runner verifies the grant and enforces single use regardless of the listener.

The wire contract is in `server/internal/connectedapps/approval.proto`. Call `multica.approval.v1.Approval/Check` with a BytesValue containing 16 bytes of workspace UUID, 16 bytes of request UUID and the 64-byte grant signature, in that order. Only the trusted process handling the decision has the grant. A positive BoolValue means a matching grant was observed, subject to membership, agent authority and expiry. It grants no right to execute and is unsafe to cache. Never log or persist the raw tool arguments or grant in an RPC trace.

## Integrity and operations

Keep the connected-app service secret in the deployment secret manager. The service derives a distinct Ed25519 key for approval receipts. Serial numbers and the previous receipt hash bind each receipt into the workspace's ordered chain. Persist a verified chain tip independently and supply it to VerifyDispatchHistory when checking for truncation. A database alone cannot reveal removal of its own tail.

Before changing the secret, drain inflight decisions, retain the old verification material under the normal retention policy and export a trusted checkpoint for each workspace. The current verifier does not bridge a historical key change automatically. Keep the old verifier available for archived receipts. Disable new approvals before any rollback to a server without the reservation guard. Preserve both the state table and usage history.

## Verification scope

TestDispatchReservation uses a migrated PostgreSQL database, two signed decisions and eight racing consumers. A test-only loopback server runs the production RPC handler with 300 fresh and 300 reused connections. The test measures P99 separately for each group, denies mutated proofs and verifies revocation and consumption without caching decisions. Use `R11_INTEGRATION_DATABASE_URL` with a disposable database. Run `go test -v -count=1 ./internal/connectedapps` from the server directory. Socket permissions and latency still need confirmation on the deployment host.
