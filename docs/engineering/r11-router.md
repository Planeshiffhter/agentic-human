# Protected inference via R38

Both R11-F10 paths use the same Node handler and tenant-scoped database. Open the AI router under batch 2. The caller needs a current workspace session and member access to send a prompt.

## Server configuration

Set R11_R38_ORIGIN to the gateway HTTPS origin without a trailing slash, R11_R38_TOKEN to a service credential from the deployment secret store and R11_R38_MODELS to a JSON array of 1–12 approved unique models. Only the local test fixture may use HTTP on 127.0.0.1. Keep the signing secret stable for the receipt retention interval. Never expose credentials to the browser.

```json
[{"modelId":"example","expectedLatencyMs":300,"qualityScore":0.9,"costPer1kTokensUsd":0.02}]
```

## Operation

POST to /api/v2/r11/ai-router-dlp or /api/v2/agentic_human/r38-unified-ai-router-dlp-guardrails with a fresh Idempotency-Key and the current workspace header. Reuse the key and exact input if confirmation is lost.

```json
{"schemaVersion":1,"promptText":"Draft a reminder","dlpMode":"block","weights":{"cost":0.3,"latency":0.3,"quality":0.4}}
```

The adapter buffers up to 64 KiB of input and 128 KiB of output before scanning across transport chunks. It checks configured key patterns, bearer credentials, card-like numbers, US SSNs and email addresses. This is pattern matching. Avoid sending other confidential material. Block mode rejects matching input before inference and withholds matching output even though an accepted inference incurs usage. Redact mode substitutes placeholders before forwarding or saving text. Disable body logging at proxies.

The server selects from its own catalog and sends a non-streaming OpenAI-compatible chat request to /v1/chat/completions. Up to three retries with jitter use a backup when available. Only 429 and 5xx with x-r38-accepted set to false permit automatic retry. Per-attempt and overall deadlines are 1.5 s and 4.8 s. Missing configuration, ambiguous failure, redirects and invalid completions fail closed. No local model handles fallback.

A valid response names the selected model, contains one stopped text choice and reports prompt, completion and total token counts that add up. The local receipt and charge commit together. GET returns the caller's visible history. PATCH marks a row reviewed with its current version. Admin DELETE removes stored text without refunding usage. Replayed requests for a deleted row or a different input conflict.

## Rollout check

Require R38 to deduplicate the opaque Idempotency-Key across models and retries, including a lost response after acceptance. Verify staging returns the same completed operation on retry and refuses a changed request. Test explicit pre-acceptance failure followed by backup success and confirm one charge and zero raw protected fields in both systems. The local HTTP fixture verifies the adapter contract only. A local routing overhead measurement excludes network time and persistence.
