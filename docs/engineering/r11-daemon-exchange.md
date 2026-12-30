# Daemon task exchange

Part of #1 (R11-F02).

Run `go run ./cmd/task-bridge` from the server module alongside a trusted worker.
Set `R11_TASK_SOCKET` to an absolute socket path under a private directory with mode 0700.
Set `R11_TASK_ORIGIN` to the HTTPS web origin. For local development the bridge accepts HTTP on the loopback IP only. Redirects are rejected.
The bridge binds a Unix socket with mode 0600. Stop it to roll back. Existing REST workers can continue without a schema migration.

## Protocol

Generate a client from `server/internal/taskbridge/task.proto`. Open the bidirectional
`multica.agent.task.v1.TaskBoard/Exchange` stream with exactly one workspace UUID
in `x-workspace-id` and one scoped personal access token in `x-api-key`.
Each BytesValue contains one UTF-8 JSON object. The reply is the board's JSON receipt.
The gateway forwards the credential on each operation so revoking a token also affects open streams.
Rotate credentials by opening a replacement stream, draining the old worker and revoking the old token.
Keep credentials, response bodies and lease tokens out of application logs.

1. Send `{"schemaVersion":1,"pool":"build"}` to list available tasks.
2. Send `{"schemaVersion":1,"idempotencyKey":"unique-operation-id","operation":{"schemaVersion":1,"action":"claim","workerId":"worker-1","id":"task-uuid","expectedVersion":1}}` with the actual task ID and current version.
3. For renew, release and complete, use a fresh key, the updated version, the same worker ID and the returned leaseToken inside the operation. Renew every ten seconds during work. Fence side effects with the task ID and lease fence. Abort work on lost ownership.

The daemon processes one response per request in order. The service admits at most 32 simultaneous board operations. It limits input frames to 16 KiB and replies to 2 MiB. On RESOURCE_EXHAUSTED, reduce concurrency. After UNAVAILABLE reconnect with the same key and unchanged operation. After ABORTED reload current state and stop using the old lease. The board rejects stale versions. A disconnected worker leaves the lease to expire in 30 seconds.
