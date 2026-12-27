# Workspace build cache

R11-F48 stores small, immutable build outputs for pnpm, Cargo and Bazel. Use it from a trusted build step with a digest pinned independently of the download. Treat the output as untrusted until the caller verifies it against that pin. A matching digest establishes byte identity. It does not establish who built the file.

## Operating boundary

Apply the foundation migrations, including 765, 828, 831 and 868. Use the non-owner role with row security enforced. Grant the same table permissions as the other Batch 10 features and only SELECT and INSERT on the usage ledger. Configure DATABASE_URL, R11_REDIS_URL and R11_SIGNING_SECRET on the server. Rotate credentials by draining the old replicas, rotating the database and Redis credentials and restarting with a new server secret. Reissue affected sessions and revoke the old credentials. No cache key depends on the secret. Set the upstream JSON limit to at least 5,596,504 bytes to allow a 4 MiB file with base64 overhead.

The workspace panel uses the native session. CI uses a workspace-scoped personal access token via X-API-Key, with X-Workspace-ID on every call. Pass secrets via the CI secret store and disable command tracing. Members may read. Only admins and owners may publish, invalidate, restore or remove. Rotate tokens by creating a replacement, testing a read, then revoking the old token. Use TLS outside local tests.

Both route names use the same policy, transaction and namespace.

- `/api/v2/r11/build-cache`
- `/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm`

## Producer and consumer contract

1. Derive inputDigest over the exact source, dependencies, lockfiles, relevant flags and build environment. Include the compiler and package manager versions in toolchainVersion and the platform and ABI in target. Use lowercase SHA-256 hex. Never upload credentials, secrets or a whole unfiltered build directory.
2. POST JSON with toolchain (bazel, cargo or pnpm), toolchainVersion, target, inputDigest, expectedContentHash and artifactBase64. Compute expectedContentHash on the raw bytes and use padded, canonical base64. Supply a fresh Idempotency-Key per logical publish. Retry a lost response with identical input and the same key. A second producer storing identical bytes at the same address is a replay. Only the first insert consumes a unit. The retry binding survives removal. Use a new key for a deliberate republish.
3. GET with exactly the five address fields as query parameters. Verify the response as bytes against the trusted expectedContentHash before writing or running anything. A 404 is a miss. Never run an error response. On 409, quarantine the artifact and rebuild from trusted inputs. Use a cold build on timeout, rate limiting or a 503. Honor retry hints and cap retries. The service limits incoming streams to 7.5 seconds and database statements to 5 seconds. Redis and ledger failures fail closed.
4. An unfiltered GET lists up to 100 recent metadata records. Accept text/event-stream for a snapshot. No list, event or mutation response returns the raw file. PATCH takes id, expectedVersion and status (invalidated or verified). DELETE takes id and expectedVersion. Reload on a conflict. Revoking a compromised token and invalidating an artifact are separate actions.

## Verification and rollback

Run `pnpm --filter @multica/web exec vitest run --config test/vitest.r11.config.ts --reporter=verbose` with a migrated disposable PostgreSQL database in R11_INTEGRATION_DATABASE_URL and a separate Redis service. It compiles the workspace catalog using TypeScript and compares ten separate authenticated reads byte for byte. One local run with TypeScript 6.0.3 emitted 33,306 bytes in 1,618 ms with an upper median of 8.2 ms for retrieval and verification. That is a 99.5% saving for this specific compilation. It excludes network transport, initial upload, checkout and the rest of CI. Re-measure representative builds on your workers before setting a fleet target.

Run `pnpm exec playwright test e2e/r11-build-cache.spec.ts` against a configured test deployment. Monitor ledger counts, misses, integrity conflicts, 429s, 503s and table size. The storage budget is 4 MiB per artifact. Schedule cleanup of unused entries with versioned DELETE. This HTTP contract is for explicit upload and restore steps. Native Bazel Remote Execution, shared filesystem mounts and arbitrary-size archives require a separate storage adapter.

For rollback, disable both route names at ingress and route workers to cold builds. Restore the prior application version and restart workers. Preserve the existing tables, especially the ledger. Do not roll back shared migration 765. Before re-enabling, test simultaneous writes and foreign workspace misses, and compare a warm artifact with the output from a clean build.
