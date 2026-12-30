# R11-F17 workspace activity snapshots

The storage panel queues a UTC month of workspace activity. This first dataset is the existing PostgreSQL activity_log, including its JSONB details. The legacy execution_logs and agent_executions names are aliases for this dataset. Live workspaces, issues, credentials and other relations stay outside the archive.

## Request and inspect

An administrator can use the storage panel or send this body with a unique Idempotency-Key to /api/v2/r11/storage-partitions or /api/v2/agentic_human/postgres-object-store-partitioning-backup.

```json
{"tableName":"activity_log","periodMonth":"2026-11","retentionDays":90}
```

The source is fixed and the server chooses the destination. A planned response records one request. It does not assert a successful backup. Repeat the same key and input after a lost reply. A changed payload conflicts. A ledger failure rolls back the request. GET shows only the current workspace. To cancel before processing, PATCH schemaVersion 1, action cancel, id and expectedVersion. Refresh on a conflict. Cancellation leaves an audit record.

## Private operator

Use a dedicated operator identity. The web role needs only its existing R11 permissions. Keep all four operator settings outside web processes and client builds.

- R11_ARCHIVE_DATABASE_URL points to the source database with migrations 759, 791 and 868 applied. Grant scoped catalog read/update, permission to lock the requester membership, read access to activity_log and ownership of a private r11_storage schema. Precreate that schema and revoke public access if the role cannot create schemas.
- R11_BACKUP_ROOT is an absolute, operator-owned directory with mode 0700 on a durable private volume separate from PostgreSQL. It must support exclusive creates, file and directory sync and no-follow opens. Deny public network access and restrict mounts to operators.
- R11_BACKUP_KEY holds 32 random bytes in 64 lowercase hex digits from a secret manager. Keep an independent recovery copy. Assign keys per deployment or workspace. Retain the preceding key securely until all corresponding snapshots have expired and recovery has been tested. Use the matching key for historical snapshots. The web API never returns paths, object names, key material or generation IDs.
- R11_RESTORE_DATABASE_URL points to a separate, empty recovery database with schema creation rights. Set it only in the recovery environment.

After a full workspace install, run the following command periodically from an operator scheduler, once per authorized workspace. Set WORKSPACE_ID to the workspace UUID. An optional snapshot UUID restricts maintenance to one request. The operator rechecks the requesting administrator before taking a snapshot.

```sh
pnpm --filter @multica/web storage:maintain "$WORKSPACE_ID"
```

The worker locks the catalog entry, partitions by one of sixteen tenant hash buckets and a UTC month range, then pages through the indexed snapshot. Every encrypted page and the manifest authenticate workspace, snapshot, month, generation and page. The worker reads all pages back and compares the row count and SHA-256 before recording backed_up. After the retention deadline it validates the private copy again before pruning the local snapshot. Only an empty partition can be dropped. This never deletes source activity. Cold objects remain available after pruning. Apply separate cold-storage lifetimes only after the recovery window.

## Recovery and rollback

```sh
pnpm --filter @multica/web storage:restore "$WORKSPACE_ID" "$SNAPSHOT_ID"
```

The recovery tool rejects occupied databases, verifies each page, workspace and time boundary and inserts into r11_recovery.activity_log in a single transaction. It recomputes a digest in PostgreSQL row order before committing. Compare the printed count and checksum with the panel. Keep recovered data isolated for review. A permission, authentication or reconciliation error rolls back the incomplete recovery.

To suspend changes stop the scheduler. A failed attempt keeps its prior catalog version. Correct storage access, capacity, credentials or row size and retry. A page may hold up to 64 rows and 16 MiB before encryption. Statements time out after two minutes and lock acquisition after five seconds. If an operator process dies or loses a commit reply, consult the catalog before cleanup. Preserve private objects until their generation is confirmed unreferenced. Code rollback can leave the catalog and operator schema intact.

## Evidence

The PostgreSQL integration test restores 131 rows spanning three encrypted pages into a newly created database. It checks a large integer, microsecond timestamps, another workspace and month, a wrong key, truncation, neighboring snapshots, revoked permissions and ledger rollback. The browser test covers an owner request and cancellation, a member denial and removal.

For a repeatable read benchmark supply R11_BENCHMARK_DATABASE_URL for an empty local PostgreSQL database named r11_f17_benchmark. Run `pnpm --filter @multica/web storage:benchmark`. It rolls the temporary partitions back. Reserve at least 8 GiB of free space. Locally, 250 indexed pages of 64 rows across ten monthly partitions with 50 million compact synthetic documents measured 2.44 ms P95 on PostgreSQL 16. The benchmark checks the query plan for a single leaf index. It measures database reads, excluding network object retrieval and representative production document sizes.
