# Workspace isolation

R11-F08 uses the existing migrated isolation table and usage ledger under PostgreSQL row-level security. Configure the gateway with PostgreSQL, Redis and a protected R11 signing secret. No browser receives the secret.

## API

Both `/api/v2/r11/workspace-isolation` and `/api/v2/agentic_human/enterprise-workspace-isolation` take an authenticated workspace selection. Use a signed-in session or a personal token. The gateway rejects ambiguous credentials. Every operation rechecks the membership in the transaction. Do not select the workspace in a JSON body.

POST with an Idempotency-Key, schemaVersion 1, isolateName and an array of capabilities. Use `tenant:export` for the manifest, `tenant:kv:read` for reads and `tenant:events:emit` for events. Reject unknown grants, host access and duplicate capabilities. The HTTP representation defaults to WASM ABI v2. Keep the same key and payload when retrying a failed reply. Reusing a live key with different parameters returns 409.

GET lists current records. With Accept text/event-stream it returns the workspace snapshot and a completion marker. PATCH takes id, expectedVersion and status (isolated, active or suspended). It cannot change a capability. DELETE requires an administrator, id and expectedVersion. Charges are retained. Once a record is deleted, do not replay old creation requests.

GET with export set to the isolate UUID and version set to its current version returns a signed JSON manifest. Only an active workspace member may download a manifest. The record must be executable, in the selected tenant and grant export. An unknown or foreign ID returns 403. A stale version returns 409. Suspension denies a new download. Copies already saved by a user cannot be recalled.

## Runtime boundary

The server derives each runtime namespace from the authenticated workspace and isolate ID. The built-in capability check uses a fresh WebAssembly instance, a fixed straight-line program without imports or mutable memory, and a bounded manifest. The TypeScript adapter passes only capability bits and byte counts across the ABI. It accepts no uploaded code. V8 and microVM are policy metadata for their own execution hosts. This component does not launch those runtimes.

A successful export is signed over the exact JSON manifest without its final signature property, prefixed with `R11-F08.export.v1/`. The process cache holds at most 128 serialized manifests for 30 seconds. A cache read requires fresh authorization, a locked row with a matching checksum and version and a new policy check. The signature binds the entire body to the current key. Private responses disable HTTP caching. Browser workspace changes cancel active operations and discard associated form state.

## Operations

On loss of Redis, PostgreSQL or the secret, fail closed. Retry a creation using its original key when service returns. Rotate signing credentials on all instances together. Retain old verification material outside the gateway when archived manifests must remain verifiable. Drain requests and disable downloads before rolling back to a version without these checks. Keep the table and usage ledger.

Run the workspace storage tests, the batch 2 and isolation panel tests, the migrated PostgreSQL and Redis integration suite and the signed-in Playwright scenario in `e2e/r11-workspace-isolation.spec.ts`. The package tests simulate a workspace switch before an earlier request resolves. The browser scenario removes a reader after warming the download cache.
