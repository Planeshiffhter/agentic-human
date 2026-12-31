# R11-F09 resource permissions

The gateway checks only the currently authenticated actor in the selected workspace. A receipt is evidence of one decision. It cannot authorize a later operation. Tool and file consumers must check again at their own mutation boundary.

## Deployment

Configure R11_R22_ORIGIN as an HTTPS origin without a trailing slash and R11_R22_TOKEN as a scoped CheckPermission credential in the server secret store. Raw HTTP is restricted to the IPv4 loopback fixture. Do not forward browser credentials. The R22 owner must enable Authzed v1 JSON transcoding for POST /v1/permissions/check on the OWN-19 service. Confirm the dedicated resource type r11_resource, IDs workspace-UUID/kind/key, subject type user with the authenticated user UUID and permissions read, edit and delete. Decisions request fullyConsistent. Only an unconditional grant with a nonempty checkedAt token is accepted. Receipts store its SHA-256 fingerprint. Rotate by deploying the replacement token to all replicas before revoking the old credential.

An intentionally separate standalone deployment can set R11_R22_MODE to standalone and leave both R22 settings empty. It supports only workspace:self through the existing workspace membership and role checks. A provider outage cannot enable this mode. Missing or mixed configuration fails closed.

## API

Both /api/v2/r11/rebac-isolation and /api/v2/agentic_human/r22-authzed-rebac-tenant-isolation use the same handler. Include X-Workspace-Id and a single authenticated session or personal token. Use a version 1 JSON body and an Idempotency-Key for POST.

```json
{"schemaVersion":1,"object":"doc:roadmap","relation":"edit"}
```

Allowed identifiers include workspace:self and doc, project, repo or task with a colon followed by an alphanumeric, hyphen or underscore identifier. GET with object returns up to 100 personal receipts, newest first. Accept text/event-stream for the snapshot and done marker. PATCH with schemaVersion, id and expectedVersion checks edit again. DELETE uses the same body, requires an administrator with delete permission and tombstones the receipt without erasing its usage evidence. A stale version or a mismatched request key returns 409.

The read-only cache holds at most 1,024 entries per process keyed by tenant, actor and resource. A transient outage may use an unexpired read grant for up to 60 seconds. A denial invalidates it. Writes always check again, even after a lost response. Each attempt has a 330 ms budget with up to three jittered retries within 1.5 seconds. Five failed requests in 30 seconds open the tenant circuit. After 15 seconds one real permission request probes recovery. No application response is taken as an implicit grant.

## Recovery

Receipt, F13 outbox event and charge share the database transaction and migrations 757, 758 and 868. An emitter should deduplicate on outboxEventId when replaying. The event carries the record checksum without exposing a user's tuples. A failed transaction leaves no outbox work. Retry the original creation key after recovery. Stop retrying on 403.

Run the batch 2 Vitest suites, the migrated R11 integration suite and e2e/r11-resource-permissions.spec.ts. Before enabling R22, revoke an actual test tuple between checks, confirm the next update fails, then restore it and confirm a fresh revision. Monitor latency, rejection counts and availability. For rollback, disable the route and drain outstanding transactions. Keep the receipt, outbox and ledger tables. Do not restore trust in client-supplied graphs.
