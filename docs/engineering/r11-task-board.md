# R11-F02 daemon task board

Both `/api/v2/r11/task-board` and `/api/v2/agentic_human/multi-agent-daemon-task-board` use migration 756. The workspace comes from an authenticated member. The daemon uses a scoped operator token in `x-api-key` and a workspace UUID in `x-workspace-id`. Use the deployment’s protected secret store. Keep lease tokens in memory.

1. Submit a title, pool and priority from the workbench. A POST requires an Idempotency-Key and records estimated usage once in the enqueue transaction. Retry a lost reply with identical content and the same key.
2. Call `runBoardTask` from `apps/web/lib/r11/batch1/task-worker.mjs` with an HTTPS origin, workspace, apiKey, workerId, pool, signal and a trusted asynchronous handle function. One turn claims at most one task. Back off on empty or busy. Operators can run independent workers up to the pool cap.
3. A worker GET with a pool query returns eligible tasks in priority order. PATCH uses schemaVersion 1, id, expectedVersion, workerId and action. Claim returns a private token. Renew, complete and release also require that token. A worker renews every ten seconds. The database clock expires a claim after thirty seconds.
4. The handler receives id, title, fence and an AbortSignal. Treat the title as data. Deduplicate downstream effects by task ID, reject older fences and honor cancellation. A failed handler releases its claim. A killed worker cannot complete a reassigned task. This protocol guarantees one admitted owner and one enqueue charge. It cannot guarantee exactly-once external effects for arbitrary handlers.

GET with Accept text/event-stream returns a snapshot followed by a refresh event on commit or timeout. Reconnect with fresh authorization. On Redis, database or signing failures, stop new work. Preserve the task ID and retry the same operation key after recovery. Lost lease responses are replayable until superseded or expired.

## Operations

Drain workers before rotating the shared signing secret. Replace the operator token in the secret store, restart workers and revoke the old credential. To roll back, stop submissions and workers, allow live leases to expire, verify the usage ledger and keep the durable rows. Disable both endpoints before deploying an older handler that permits unrestricted status updates.

The integration suite kills a real Node worker after the database commits its claim, then lets two workers race following actual expiry. It checks one handler execution, a completed row at version four and one seven-unit ledger entry. This test uses local PostgreSQL and Redis. It does not establish fleet throughput or the gRPC service-level targets.
