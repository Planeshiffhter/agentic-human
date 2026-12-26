# Index a committed codebase

R11-F62 keeps one current graph per workspace and repository. Keep each repository on a consistent branch and directory scope. Replacing a graph removes obsolete declarations and edges atomically. Reading a symbol requires the full current commit ID.

## Build an index

Install the repository’s pinned dependencies. From the root of a trusted checkout run this command, substituting the project, commit, currently displayed version and TypeScript directory.

```sh
node scripts/r11-git-symbols.mjs owner/project HEAD 0 src > /tmp/r11-index.json
```

Use version zero for a new map. The script resolves HEAD and reads Git blobs. The TypeScript compiler follows relative imports and resolves direct calls between known symbols. It does not run project code, load project plugins or index files outside the chosen scope. Dynamic targets and external dependencies can be absent. Uncommitted changes and symlinks are excluded. Review the symbol count before publishing. An empty snapshot removes all existing nodes.

To refresh on a Git event, run this step in a trusted post-merge job for the chosen branch. Read the current version from GET, verify the event still points to the branch tip, regenerate for that tip, then POST. Serialize publishers per repository. A stale writer must reread the version and verify the branch again. A full snapshot replaces all files for this scope. Avoid partial inputs.

## Publish and query

Use the signed-in workspace panel or either endpoint.

- `/api/v2/r11/codebase-map`
- `/api/v2/agentic_human/legacy-codebase-archaeological-map-r42-graph-sync`

Send a native session or scoped X-API-Key with X-Workspace-ID over TLS. Administrators publish with a new Idempotency-Key for each logical snapshot. Retry the identical request after a lost reply. A changed payload or stale version returns 409. A retry of the last accepted request returns its original record and costs zero additional units. Only the current version is queryable. PATCH and DELETE cannot edit the evidence. Roll back a bad graph by publishing a known good commit with the current expectedVersion.

The JSON format accepts schemaVersion 1, repoSlug, commitSha, expectedVersion, indexerEngine, symbols and symbolEdges. External SCIP or Tree-sitter producers must export the same normalized format with stable symbol IDs, names, relative paths, one-based lines and directed, typed edges. Native SCIP protobuf decoding and remote R42 synchronization are separate integrations. Only a trusted publisher may establish which graph belongs to a revision.

Members list metadata with GET. Send repoSlug, commitSha and symbol to find an exact identifier or all matches by name. Edges include incoming and outgoing relationships. GET with Accept text/event-stream returns a metadata snapshot. A missing or stale revision and a missing symbol both return 404. Monitor version conflicts, failed ledger writes and p95 hop latency. One local two-symbol PostgreSQL fixture measured 2.44 ms at p95 over 20 reads, excluding authentication, network and browser time. Benchmark representative workloads before committing to a latency target.

## Limits and recovery

The local producer accepts up to 500 files and 4 MiB of source. The API accepts a 1 MiB JSON snapshot with up to 3,000 symbols and 8,000 edges. Discard failed or oversized output. Publication requires Redis and a PostgreSQL transaction. A four-second upload deadline, statement timeout and ledger rollback protect failed writes. The [runtime guide](r11-runtime.md) covers credentials. Revoke publisher tokens on staff changes, replace them in the trusted job and verify read and write roles again.

Run `node --test scripts/r11-git-symbols.test.mjs`, the Batch 13 tests, the PostgreSQL and Redis integration suite, then `pnpm exec playwright test e2e/r11-codebase-map.spec.ts`. Test a rename and a different workspace. To disable, suspend the hook and block both endpoints before reverting the app. Keep migration 768, the row policies, tenant indexes and ledger.
