# R11-F16 release and key rotation

The source is `server/pkg/publicapi/v1/openapi.yaml`. Version 1.0 freezes the five operations marked `shared_resource` and their DTOs. Plugin installation, storage and context keep their existing policies. The schema checksum covers the exact OpenAPI and protobuf bytes. The generator checks it before any writes, including with `--write`. Preserve this baseline and add another version for an incompatible contract.

## Clients

Use `createClient` from `apps/web/lib/r11/batch4/sdk/client.ts` with an authenticated transport. It receives method, versioned path, optional JSON body and headers, and should reject unsuccessful responses. Preserve revision headers verbatim if an integer exceeds the JavaScript safe range. In Go use `sdkv1.NewHTTP` with an authenticated transport or `sdkv1.NewGRPC` with a secured connection. The Go gateway exposes `Register` for a server with a caller-authenticating interceptor. Its dispatch function must enforce the supplied operation scope and the workspace and project checks of the original service. Missing dispatch fails closed. No public listener is enabled by importing the package.

The protobuf envelope carries the canonical JSON DTOs. It preserves absent and null fields and avoids a second vocabulary for resource types. Request deadlines, response size and body fields are checked before returning a typed result. Transport security and credentials belong to the host. The resource handlers retain their own authentication and authorization.

## Scoped artifact verification

Use the workspace SDK grants tab, or POST to `/api/v2/r11/sdk-v1` or `/api/v2/agentic_human/frozen-v1-0-openapi-grpc-typed-client-sdks` with the workspace session and an Idempotency-Key. A minimal request is

```json
{"grantName":"release","sdkLanguage":"typescript","contractVersion":"v1.0","scopes":["issues:read"]}
```

The grant checks artifact integrity and scope for its issuer. Resource access still requires the existing API credential. Store the first response's sdkKey securely. Use it only in the x-sdk-key header with the same actor and workspace on a GET with grant and scope query parameters. Compare the returned manifest digest to the generated file before distribution. The service stores only a hash and short prefix. A replay returns the existing record without the key. History and events exclude the key and hash.

For rotation create and validate a replacement, then PATCH the original with schemaVersion 1, its id, expectedVersion and action revoke. After a lost create response refresh history and revoke before making a fresh request. A conflict requires a fresh version. An unavailable ledger rolls back creation and usage. During an outage suspend artifact distribution. To roll back, restore the matching generator, manifest and clients together, preserve revoked rows and reissue any grants for an incompatible checksum.

## Verification

From the repository root with the workspace dependencies and Go toolchain installed run

```sh
node --test server/pkg/publicapi/sdkv1/generate.test.mjs
(cd server && go test -race ./pkg/publicapi/...)
pnpm --filter @multica/web exec vitest run lib/r11/batch4 features/r11-prod/sdk-panel.test.tsx
```

Use only a migrated disposable PostgreSQL database for the following test. Set DATABASE_URL to that database and run from the root. It installs a test plugin with four permissions and uses the repository's existing plugin SDK and generated TypeScript client to read each other's issue edits and comments through the real Go handlers.

```sh
(cd server && go test -tags=sdkcompat -count=1 -run '^TestSDKv1PluginCompatibility$' -v ./internal/handler)
```

Run the web R11 integration suite with its isolated Redis and PostgreSQL fixtures, then `pnpm exec playwright test e2e/r11-sdk.spec.ts` against the signed-in test stack. Include concurrent create/replay, wrong tenant or scope, ledger failure, revocation and membership removal. Check blank history and a hidden key after changing workspaces. Record local latency separately from deployment latency.
