# R07 usage and trace delivery

Open the batch 3 telemetry tab or send a workspace-scoped POST to /api/v2/r11/telemetry-slo or /api/v2/agentic_human/r07-telemetry-error-usage-metering-hook. A member records a completed observation with a stable Idempotency-Key. Never put identifying information in a service name or key.

```json
{"schemaVersion":1,"traceId":"0123456789abcdef0123456789abcdef","serviceName":"editor","latencyMs":310,"isError":false,"costUsd":0.02}
```

The request commits a delivery record and one usage unit together. Replaying the original input with the same key is safe. Changed input gets 409. Capacity is 1,000 pending observations per workspace. Back off on 429. Use a unique W3C trace ID per logical trace. Non-hex legacy IDs are mapped deterministically. Errors and values over the latency or cost threshold override head sampling. A dropped trace still contributes a usage delta. Export never runs on the ingestion path.

## Operator procedure

Set R11_R07_ORIGIN to the collector HTTPS origin and R11_R07_TOKEN to the service credential in the server secret store. No URL paths, redirects or browser secrets. The HTTP exception for 127.0.0.1 supports local tests.

Use an administrator session in the panel to export metrics then sampled spans. For scheduled delivery, set R11_APP_ORIGIN, R11_EXPORT_WORKSPACE and R11_EXPORT_TOKEN to the application origin, workspace ID and a workspace-scoped admin credential in an isolated deployment job. Run `pnpm --filter @multica/web export:telemetry` once per scheduled invocation. Each invocation reads at most 20 pending observations and resumes each unfinished sink. Back off on failure and inspect persistent rejects before resuming.

PATCH requires schemaVersion 1, id, expectedVersion and sink (metrics or traces). The server serializes changes to a row and acknowledges each destination separately. Success requires an OTLP/HTTP 200 JSON acknowledgement with no rejected records within 1.5 seconds. Responses above 8 KiB fail. An ambiguous or failed delivery leaves its sink pending. A 409 requires a fresh read. Deletion and arbitrary edits are disabled.

## Staging verification

R07 must deduplicate on the stable Idempotency-Key per window and sink. This is an application requirement beyond ordinary OTLP delivery semantics. Drop a response after ingestion, restart the exporter and confirm one delta and one correlated span in the receiver. Compare process CPU with recording enabled and disabled at the same traffic mix and throughput. Include the exporter and database in the deployment measurement. The local microbenchmark measured the sampler and serialization separately and cannot establish the 1.5% budget.
