# Typed tool requests through R38

Use the tool approvals tab in batch 3 or POST to /api/v2/r11/mcp-gateway or /api/v2/agentic_human/typed-mcp-server-tool-schema-contract with a workspace credential and fresh Idempotency-Key. The v1 allowlist contains one read-only document summary operation. Unregistered tools, endpoint overrides, approval flags, caller-provided schemas and extra parameters are rejected.

```json
{"schemaVersion":1,"toolName":"document.summary","params":{"documentId":"e473495c-b900-44f7-ac3b-df4f3c81fa2f","maxWords":100}}
```

A member requests an operation. A separate signed-in administrator checks the document ID and word limit, then approves or denies it. The requester alone can execute an approval or cancel a pending or approved request. Requests expire ten minutes after creation. PATCH takes schemaVersion, id, expectedVersion and action (approve, deny, cancel or execute). Changed, stale or expired requests must be reviewed again. GET and SSE return the caller's own requests and pending work for eligible reviewers. An output is returned only on successful execution. The audit row retains its digest. A lost success response cannot be used to fetch an old private summary.

## Operator contract

Supply R11_MCP_POLICY_ORIGIN and R11_MCP_POLICY_TOKEN for the R22 service and R11_MCP_ORIGIN and R11_MCP_TOKEN for the approved R38 server. These are distinct, deployment-only HTTPS origins and scoped credentials. Only the local fixture may use HTTP on 127.0.0.1. Do not log bodies or authorization and capability headers.

The server rechecks the reviewer's role. R22 POST /v1/capabilities/check must authorize the requester, workspace, document, tool version, permissions, input hash, invocation and reviewer together. It must return allowed, an opaque token, the canonical scopeHash and expiresAt in Unix milliseconds no more than 60 seconds ahead. Denied, late, malformed or mismatched decisions fail closed. The token is forwarded only to the call as X-R22-Capability. R38 must enforce its scope and expiry.

The MCP endpoint is /mcp. The adapter negotiates 2025-03-26, acknowledges initialization, and checks tools/list before tools/call. Pin the exact JSON input schema and the version and permissions in _meta to the manifest in mcp-client.ts. The adapter accepts single JSON responses, checks request IDs, and rejects streaming and partial replies. R38 must deduplicate tool invocations by the stable Idempotency-Key including after a lost acknowledgement or a database rollback. A response over 64 KiB, per-request timeout over 1.5 seconds or aggregate timeout over 4.8 seconds cannot produce success. An outage leaves the request unexecuted locally. Check the receiver before retrying ambiguous operations. No alternate unapproved endpoint is attempted.

Rotate service credentials via the deployment secret manager and keep old credentials valid until outstanding calls finish. Drain approved invocations before changing the internal signing key or manifest. To suspend dispatch remove the server configuration, then verify that new calls fail closed. Keep the invocation ledger intact on rollback.

## Verification

Run the F12 contract, batch 3 and tool panel tests, the PostgreSQL integration suite and the tool approvals browser scenario. Recheck independently against the approved R22 and R38 deployment. Confirm that read grants cannot authorize another document or workspace and that replay after a billing rollback has only one upstream effect.
