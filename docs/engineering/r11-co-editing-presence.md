# Co-editing presence

R11-F03 publishes a local editor's Yjs caret after the Hocuspocus document has synchronized. The primary endpoint is `/api/v2/r11/co-editing-presence`. The compatibility endpoint is `/api/v2/agentic_human/live-human-agent-co-editing-presence`.

## Trust boundary

Workspace rooms are visible to members with read permission. The reserved room `doc-<document UUID>` additionally requires a current browser or task collab ticket from the Go API on every request. An operator token alone cannot open a document room. Configure the web server’s remote API URL and normal authentication, PostgreSQL, Redis and R11 signing secret. Enable document collaboration and use the installed R11-F03 route. There is no second client secret. Rotate service credentials through the deployment secret manager and reconnect clients.

POST sends schemaVersion 1, roomId, sessionId, tick, statusLabel, cursorOffset and a bounded vectorClock. The actor comes from the authenticated request. Every POST and DELETE needs an Idempotency-Key. Duplicate ticks with altered data fail. A leave carries the next tick and prevents delayed updates from resurrecting that session. A new connection creates a new session ID. Coordinates count UTF-16 units across Yjs text nodes. Document contents and arbitrary awareness fields stay local.

## Recovery

Read a room using GET with roomId. A stream using Accept text/event-stream sends one authorized snapshot, then a refresh instruction on a change or after fifteen seconds. Reopen it for a new membership and document access check. When disconnected the client clears the view and can reconnect. An editor sends a heartbeat every ten seconds and coalesces movement for the durable view. The live editor itself continues to use the Yjs transport. A graceful exit sends DELETE. Unreachable sessions disappear after thirty seconds. The database retains historical session rows for replay protection.

To disable this projection, remove the installed feature and disable its two routes together. Live document edits remain with Hocuspocus. Keep migration 756 and retain tombstones until in-flight updates have expired.

## Verification

The database integration test drives two sessions through both routes, observes a stream refresh, ages one row, checks that the other cursor remains and rejects stale updates. The editor tests resolve a real Yjs position and verify revocation stops heartbeats. The workbench tests split an SSE frame and switch to a denied room. These checks cover correctness. The collaboration suite opens 50 WebSocket sessions, records all 980 peer deliveries across 20 cursor moves, then reconnects one disconnected editor after a missed edit. The test requires matching Yjs state vectors, and reports P95 delivery and catch-up time. It uses the real local Hocuspocus transport and a controlled storage fixture. Run the same scenario on the deployed network before making a deployment latency claim.

## Task-scoped cursors

A task process uses its existing bearer task token and sends the bound workspace ID in `x-workspace-id`. Include `?roomId=doc-<document UUID>` on every method, including writes, and match that room in the update. Never send session cookies or an API key alongside a task token. The client cannot supply the actor.

For each request the web service calls the Go document ticket endpoint. Only a middleware-authenticated task receives a task actor binding. The sponsoring user must still be a workspace member. The projection uses a distinct `agent/<agent UUID>` identity and `actorType` so using the same session name cannot overwrite the human's cursor. Disable the task credential to stop new updates. The final heartbeat expires after 30 seconds. Deploy the Go change before the web update. Older Go servers omit the binding, so the client fails closed.

A slow snapshot refresh clears the prior list after 400 ms. Interrupted streams and transient 429 or 5xx replies allow up to three retries with increasing jitter. The client honors the server's retry interval up to 30 seconds. An explicit membership denial stops recovery. Selecting a room again starts a fresh authorized request.
