# Voice and screen sharing

Part of #1 (R11-F07).

Sign in to the workspace and open Voice & Screen Pair in batch 2. For a voice call, enter the other member's user ID and choose Start call. To share a tab or window, select the sharing option before starting. Only the inviting browser may share. The other person joins with the session ID within two minutes. Both users must allow microphone access. No camera or system audio is requested.

Calls use browser WebRTC with direct peer connectivity. The devices must be reachable by each other. Browser capture requires a secure context, such as HTTPS or localhost for development. Whole-monitor sharing is rejected. Invitations expire after two minutes and answered sessions expire after 30 minutes. Ending a selected track, leaving the page, losing permission or disconnecting stops local capture. A participant who cannot reach the signaling service will also disconnect. The client rechecks permission every three seconds during a call. This is not an SFU or a guaranteed relay through restrictive NATs.

## Server setup

Use the web gateway, migrated PostgreSQL, Redis and the R11 signing secret from the deployment secret manager. No user-supplied room provider URL or long-lived browser credential is required. Both API paths accept the same version 1 commands under the `?pair=1` query.

- `/api/v2/r11/voice-pair-mode`
- `/api/v2/agentic_human/voice-screen-share-pair-mode`

Send a workspace credential and `x-workspace-id`. Every POST needs an `Idempotency-Key`. Reuse the key and identical JSON body on a lost reply. The invite requires `peerId`, `sdp` and a mode of `voice` or `voice+screen`. The answer requires `sessionId`, `sdp` and `expectedVersion` 1. Leave requires `sessionId` and the last observed version. All three commands include `schemaVersion` 1 and the corresponding `action`. The first answer records one usage entry in the session transaction. A failed ledger insert rolls back the answer.

Read with GET and `sessionId`. Only participants may retrieve the other party's session description. The event-stream representation omits both descriptions. Offers and answers include network candidates. Keep them out of logs. They are encrypted at rest with a per-session key and removed on explicit leave. The generic list, update and delete APIs exclude these rooms. Expired, abandoned rooms cannot be reopened. Apply the workspace retention policy to purge expired rows.

## Rotation and rollback

Stop taking new calls and drain active sessions before changing the signing secret. A changed secret invalidates old session seals. Coordinate all replicas before restoring traffic. To roll back, drain sessions and deploy the preceding web build. Preserve the append-only usage ledger. Do not replay charges or copy session descriptions to a different workspace.

Run the pair room component tests, the Batch 2 contract tests, the PostgreSQL and Redis integration suite, and the Playwright voice test in Chromium. The browser test requests simulated microphones and uses a real peer connection. Production relay connectivity, delivery of scheduled webhooks and sustained load require separate verification.

## Optional scheduled notifications

Apply migration 871 to index scheduled rows. The web service accepts a comma-separated list of workspace UUIDs in R11_PAIR_WEBHOOK_WORKSPACES. Only trusted deployment configuration selects workspaces. R11_PAIR_WEBHOOK_DELAY_MS is a fixed notification delay from 0 to 86400000. Leave the workspace list empty to disable enqueueing.

Run one supervised worker for each workspace and destination. From the repository root run `pnpm --filter @multica/web dispatch:pair` with the existing DATABASE_URL and R11_SIGNING_SECRET, the selected R11_PAIR_WORKSPACE UUID, R11_PAIR_WEBHOOK_URL and a different R11_PAIR_WEBHOOK_SECRET of at least 32 characters. Use a restricted database identity with the R11 workspace policies enforced. The destination must be an operator-approved HTTPS endpoint without credentials, query or fragment. Plain HTTP is limited to the local test receiver on 127.0.0.1. Redirects are refused.

Each invite, answer or leave commits one redacted CloudEvent in the same workspace transaction as the change. Notifications contain no session descriptions, credentials, addresses or user names. The gateway hides queue rows from room and general APIs. Consumers must verify X-Pair-Signature over the raw body using HMAC-SHA256, match the workspace in the subject, deduplicate Idempotency-Key in the same transaction as their side effect and ignore older room versions. A lost acknowledgement may cause redelivery.

The worker claims at most 32 due rows using SKIP LOCKED and a 15-second lease. Only the current lease can acknowledge a delivery. Unacknowledged work is reclaimed after expiry. A timeout, 429 or server error schedules up to three retries with exponential jitter. Five transient errors in 30 seconds suspend this worker for 30 seconds. Check failed records, queue age and destination receipts before a manual replay. Do not reset event IDs. Drain scheduled work before key rotation. To roll back, remove the opt-in list, drain the worker, then stop it. The down migration removes the index and preserves the audit rows.
