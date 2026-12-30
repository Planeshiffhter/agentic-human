# Workspace edge performance

Part of #1 (R11-F21). Open the Batch 5 edge performance tab. The primary route is `/api/v2/r11/edge-perf`. The alias is `/api/v2/agentic_human/edge-caching-streaming-latency-optimization`. Both use the same workspace and backend controls described in [R11 deployment](r11-runtime.md).

## What can be cached

Only a count and P95 of previous GET handler times may enter the Redis summary cache. The window covers up to 50,000 R11-F21 reads in the last 24 hours. The handler measures through the database read, excluding the final audit write, transaction commit and network. The panel separately measures time to response headers and shows hits out of eligible reads in the current session. Saved baseline and optimized P95 values are operator inputs.

Every read requires fresh authorization, admission, a live membership lock and row security. Records, retry keys, credentials, HTTP responses and event streams never enter the cache. A client can force fresh aggregation with Cache-Control no-cache or no-store. Event streams read directly from PostgreSQL. Both formats return no-store. A Redis admission outage fails closed. If only the summary read or fill fails, the handler returns a degraded result computed from PostgreSQL.

The keys use a workspace and feature namespace distinct from builds and offline mutations. Entries carry a signed workspace and expiry, with a five-second lifetime below 100 samples and 30 seconds thereafter. Every replica uses the same PostgreSQL transaction lock to serialize cold fills and invalidations. A writer deletes the key before commit while holding this lock. A failed deletion rolls back the change. A subsequent rollback after deletion costs a cache miss. The ledger remains authoritative.

## Operations

Allow GET, SET with EX and DEL for the summary namespace on the shared Redis primary. Grant the web role SELECT and INSERT on agentic_human_batch5_usage_ledger with the existing workspace policies. Avoid replica reads. Rotate R11_SIGNING_SECRET on all instances together and drain old instances first. Invalid signatures force a fresh calculation. To roll back, drain writers, restore the previous application and let the short-lived keys expire. No migration is required.

A member can submit a benchmark with a stable Idempotency-Key. A retry of the same input incurs no second charge. Changing input under that key returns 409. PATCH accepts the record ID, expectedVersion and active or disabled status. Only an administrator can DELETE with ID and expectedVersion. After a conflict refresh the current version. Cancellation does not undo a committed write.

## Reproduction

Use the integration recipe in r11-runtime.md and run the dedicated batch5 and workbench Vitest suites. Run `pnpm exec playwright test e2e/r11-edge.spec.ts` against the built application, Go server, PostgreSQL and Redis. Two separate sessions observe updates. After membership removal the second session must be denied even on a warm cache.

For a local comparison, seed an isolated workspace with 50,000 synthetic GET rows with feature_id R11-F21, one second apart, and latency_ms equal to the sequence number modulo 101. Warm both paths once, then alternate 20 authenticated no-cache and 20 ordinary GETs against the production Next server. Check the returned cache state and sample count. Sort each series and compare the 19th time to headers. The local run measured 55.14 ms bypass and 17.06 ms warm, a 69% reduction. This tests the workspace summary on loopback. Repeat at the deployment edge with representative traffic before forecasting production latency.
