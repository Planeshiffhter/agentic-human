# R24 hybrid issue search

The batch 3 search tab and both authenticated routes use the same server-side search implementation. POST to /api/v2/r11/hybrid-search or /api/v2/agentic_human/r24-hybrid-lexical-vector-search-adapter with Idempotency-Key, a workspace credential and a strict request.

```json
{"schemaVersion":1,"queryText":"camera focus","topK":10}
```

A workspace member can request up to 50 matches. Only the server builds the ACL. In this version the source of truth is the workspace issue table. Workspace-visible and unassigned issues are in scope for members. A private project always requires explicit project membership, even for an owner. The endpoint rejects a guest, multi-actor input, caller-provided candidates, embeddings or ACLs.

## Deployment

Configure R11_R24_ORIGIN and R11_R24_TOKEN as protected HTTPS service settings. Only a local fixture may use 127.0.0.1 over HTTP. Grant the application database role read access to issue id, title, updated_at, project_id and workspace_id, project id, workspace_id and visibility, and project_member project_id, workspace_id and user_id. It also needs the existing member lookup, RLS checkpoint table and append-only ledger grants. No new search index or table is needed.

R24 POST /v1/search accepts schemaVersion 1, mode bm25 or quantized_ann, queryText, limit 100 and a filter containing workspaceId, actorId, projectIds and includeUnassigned. Both requests use the same filter. The server rejects more than 4,096 accessible project IDs rather than sending an unfiltered query. The receiver must support both modes and return schemaVersion, tenantId, mode and an ordered hits list containing only id and revision. Each revision is the decimal Unix timestamp of issue.updated_at in microseconds. Configure indexing to refresh it on source changes. Responses may contain at most 100 hits and 32 KiB per ranking.

## Freshness, replay and recovery

Recheck both rankings against current database membership, revision and source existence after the provider responds. Drop duplicates and inaccessible results before scoring. Use reciprocal rank fusion with constant 60 and deterministic ID tie breaking. Return only current database titles. The checkpoint retains validated ranks and a keyed request digest. Raw queries, embeddings, titles and provider snippets are excluded from storage. GET, SSE and replay recheck source visibility. DELETE takes schemaVersion 1, id and expectedVersion and clears the caller's saved ranks. There is no refund on deletion.

The two searches share a 4.8 second deadline. Each has a 1.5 second attempt limit and up to three retries with jitter on throttling or server errors. If either fails, no new checkpoint or usage charge is created. Existing authorized history remains available. Disable new requests by removing the service configuration. Rotate the search token by deploying the replacement and revoking the prior token once in-flight calls drain. Keep the signing secret stable across the replay window.

## Staging acceptance

Index a private issue and revoke access during a query, then delete the source while retaining a stale index entry. Verify no restricted match in either rank, response, history, SSE or replay. Confirm that R24 enforces both filters and measure P95 with production-sized indexes and representative project counts. Local HTTP fixtures exercise the adapter only.
