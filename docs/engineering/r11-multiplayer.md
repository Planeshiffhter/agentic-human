# Multiplayer snapshot operations

Part of #1 (R11-F22). Install the Next application, Go API and a single Hocuspocus service together. Use [the shared R11 setup](r11-runtime.md) and enable FF_DOCS_V1 in the Go API. Configure REMOTE_API_URL for Go, R11_COLLAB_ORIGIN and COLLAB_INTERNAL_URL for the same internal collaboration origin, and MULTICA_API_URL on the collaboration host for Go. Use HTTPS outside local tests. Provision the same private COLLAB_SECRET on Go and Hocuspocus. Never expose it to a browser. Rotate both services together after draining live writers. The web service needs no copy of this secret.

## Saving and reconnecting

Select a workspace document under Batch 5, CRDT Multiplayer. Open the shared editor in another tab for edits, presence and offline merge. Save snapshot asks Hocuspocus to flush the room, then records the durable revision, vector, byte count and SHA-256. Awareness is ephemeral. The document remains authoritative. Removing a receipt hides it from history and keeps a tombstone for idempotency. It does not delete document text or reverse a charge.

Both /api/v2/r11/crdt-multiplayer and /api/v2/agentic_human/r11-crdt-multiplayer-co-editing-presence require the native browser session, X-Workspace-ID and X-CSRF-Token. Every request needs a fresh document ticket. GET takes roomId and returns up to 50 receipts. The event stream sends an initial snapshot and closes on a refresh signal or timeout. Reopen with fresh authorization. POST takes schemaVersion 1, roomId and an Idempotency-Key header. Reuse the key after a lost reply. PATCH and DELETE also take id and expectedVersion. PATCH accepts saved or archived. DELETE requires administrator access.

Deploy the Go ticket issuer before enabling snapshot writes. Each ticket includes an opaque aclRevision tied to the workspace membership row and document. A missing revision prevents autosave with HTTP 503. A membership update during autosave invalidates the receipt even when the same role is restored.

A 409 means state changed, edits are in flight or a retry conflicts. Refresh first. On 503 the caller must not infer a successful save. A last verified receipt can only be returned after fresh authorization. The document autosave may already be durable if the receipt transaction failed. A retry records the then-current durable revision. Admission, database and ledger failures fail closed. Reconnect resets a compacted epoch through the existing editor protocol.

## Verification and rollback

Run the collaboration suite with R11_ASSERT_LATENCY=1 for the loopback 25-editor propagation budget. Run the PostgreSQL and Redis suite, the Batch 5 and multiplayer web tests and e2e/r11-multiplayer.spec.ts with two signed-in browser contexts against the production build. Use a consistent browser and application origin for cookie writes. Repeat latency measurements with deployed network conditions. The shared ticket has no explicit ACL revision, so reauthorization on every operation and after autosave remains required.

Drain the snapshot routes before rollback. Do not reopen an older generic F22 endpoint over live receipts, since it lacks per-document checks. Preserve the snapshot table, usage ledger and document state. The shared checkpoint implementation is also in PR #4. Keep a single copy when integrating #4, #6 and #25 and rerun the room tests.
