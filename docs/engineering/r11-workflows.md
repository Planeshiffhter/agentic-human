# Durable R03 deliveries

Use the batch 3 workflow tab as an administrator or send an authenticated POST to /api/v2/r11/cloudevents-bridge or /api/v2/agentic_human/r03-cloudevents-durable-workflow-bridge with a unique Idempotency-Key. Reuse the key only for the same request. The server reserves R11- keys for internal producers.

```json
{"schemaVersion":1,"workflowId":"demo","eventType":"com.kestrel.r11.workflow.triggered.v1","eventData":{"source":"ui"}}
```

The mutation and one usage entry commit together. The server chooses the UUID, partition, signature, delivery state and attempts. Internal producers use the same outbox repository within their workspace transaction. GET and SSE expose delivery metadata. Events cannot be edited or deleted through the API.

## Delivery and recovery

Configure R11_R03_ORIGIN as the approved R03 HTTPS origin and R11_R03_WEBHOOK_KEY as a separate secret of at least 32 characters on the application server. Only the 127.0.0.1 test fixture uses plain HTTP. Configure an isolated scheduled job per workspace with R11_APP_ORIGIN, R11_BRIDGE_WORKSPACE and its scoped administrative R11_BRIDGE_TOKEN. Run `pnpm --filter @multica/web dispatch:workflows` once per dispatch interval. Each invocation considers up to 20 due events. A failure leaves remaining work queued and returns a nonzero exit.

A claim acquires a row lock and commits a versioned delivery lease. The next PATCH uses that version to deliver the event. A crash after accepting a claim or losing an acknowledgement leaves the same event eligible at lease expiry. Leases last 8, 16, 32 and 64 seconds plus jitter. The dispatcher stops after the initial attempt and three retries. Administrators can requeue exhausted events without changing identity. During an outage stop the job, leave the table intact and resume when R03 recovers.

R03 receives CloudEvents 1.0 structured JSON at /v1/events. Require the gateway to validate X-R11-Signature as sha256= plus the hex HMAC-SHA256 of the request body under the shared webhook key. Before performing a side effect it must atomically store the result by source and id. On duplicate delivery return the original receipt. Acknowledgement requires HTTP 200 and a JSON object containing acknowledged set to true, the original source and eventId, and a nonempty receiptId. The timeout is 1.5 seconds. The sender cannot guarantee a single effect without receiver deduplication.

To rotate the webhook key, accept both at the receiver, switch the sender and retire the old key after outstanding requests complete. Drain the outbox before rotating the separate internal signing secret. To roll back, stop dispatch, retain pending rows and redeploy a compatible reader. Never replay under new event IDs.

## Validation

Exercise the command tests, the batch 3 contract and route tests, the PostgreSQL integration suite and e2e/r11-workflows.spec.ts. Before rollout verify that the approved R03 receiver deduplicates side effects when a completed transaction loses its acknowledgement. The local receiver test discards the first response and recreates the handler against the same database.
