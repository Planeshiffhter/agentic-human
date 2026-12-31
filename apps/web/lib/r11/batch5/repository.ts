import { canonicalChecksum } from "../crypto";
import type { PgExecutor } from "../db";

export type Batch5FeatureKey = "f21" | "f22" | "f23" | "f24" | "f25";

const FEATURE_TABLES: Readonly<Record<Batch5FeatureKey, string>> = {
  f21: "agentic_human_perf_benchmark_runs_f21",
  f22: "agentic_human_collab_crdt_snapshots_f22",
  f23: "agentic_human_report_schedules_f23",
  f24: "agentic_human_document_export_jobs_f24",
  f25: "agentic_human_experiment_assignments_f25",
};

export interface Batch5Record {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payload: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RawBatch5Row extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  status: string;
  payload_json: Record<string, unknown> | string;
  audit_checksum: string;
  version: number;
  created_at: string | Date;
  updated_at: string | Date;
}

function mapRow(row: RawBatch5Row): Batch5Record {
  const payload =
    typeof row.payload_json === "string"
      ? (JSON.parse(row.payload_json) as Record<string, unknown>)
      : row.payload_json;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    payload,
    auditChecksum: row.audit_checksum,
    version: Number(row.version),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export class PgBatch5Repository {
  constructor(private readonly db: PgExecutor) {}

  private tableFor(feature: Batch5FeatureKey): string {
    return FEATURE_TABLES[feature];
  }

  // Serialize revisions per workspace and flag across replicas. Immutable
  // receipts are the high-water mark even after a process restart.
  async latestRollout(tenantId: string, flagKey: string) {
    await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      JSON.stringify(["r16", tenantId, flagKey]),
    ]);
    const result = await this.db.query<{ revision: string; digest: string }>(
      `SELECT payload_json->>'ruleRevision' AS revision, payload_json->>'ruleDigest' AS digest
       FROM agentic_human_experiment_assignments_f25
       WHERE tenant_id=$1 AND idempotency_key LIKE 'r16/%' AND payload_json->>'flagKey'=$2
       ORDER BY (payload_json->>'ruleRevision')::bigint DESC LIMIT 1`,
      [tenantId, flagKey],
    );
    const row = result.rows[0];
    return row ? { revision: Number(row.revision), digest: row.digest } : null;
  }

  async listByTenant(feature: Batch5FeatureKey, tenantId: string): Promise<readonly Batch5Record[]> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch5Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1
        ORDER BY updated_at DESC
        LIMIT 100`,
      [tenantId]
    );
    return res.rows.map(mapRow);
  }

  async findByIdempotencyKey(
    feature: Batch5FeatureKey,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Batch5Record | null> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch5Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND idempotency_key = $2
        LIMIT 1`,
      [tenantId, idempotencyKey]
    );
    const row = res.rows[0];
    return row ? mapRow(row) : null;
  }

  async create(
    feature: Batch5FeatureKey,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payload: Record<string, unknown>;
    }
  ): Promise<{ readonly record: Batch5Record; readonly replayed: boolean }> {
    const existing = await this.findByIdempotencyKey(
      feature,
      input.tenantId,
      input.idempotencyKey
    );
    if (existing) {
      return { record: existing, replayed: true };
    }

    const table = this.tableFor(feature);
    const auditChecksum = canonicalChecksum({
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      status: input.status,
      payload: input.payload,
      version: 1,
    });

    const res = await this.db.query<RawBatch5Row>(
      `INSERT INTO ${table} (tenant_id, idempotency_key, status, payload_json, audit_checksum, version)
       VALUES ($1, $2, $3, $4::jsonb, $5, 1)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [input.tenantId, input.idempotencyKey, input.status, JSON.stringify(input.payload), auditChecksum]
    );
    const row = res.rows[0];
    if (!row) throw new Error(`Failed to insert record into ${table}`);
    return { record: mapRow(row), replayed: false };
  }

  async updateWithOptimisticLock(
    feature: Batch5FeatureKey,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status: string;
      readonly payloadPatch: Record<string, unknown>;
    }
  ): Promise<
    | { readonly ok: true; readonly record: Batch5Record }
    | { readonly ok: false; readonly reason: "not_found" | "version_conflict" }
  > {
    const table = this.tableFor(feature);
    const currentRes = await this.db.query<RawBatch5Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND id = $2
        LIMIT 1`,
      [input.tenantId, input.id]
    );
    const current = currentRes.rows[0];
    if (!current) return { ok: false, reason: "not_found" };
    const mapped = mapRow(current);
    if (feature === "f25" && mapped.idempotencyKey.startsWith("r16/")) {
      return { ok: false, reason: "version_conflict" };
    }
    if (mapped.version !== input.expectedVersion) {
      return { ok: false, reason: "version_conflict" };
    }

    const nextVersion = mapped.version + 1;
    const mergedPayload = { ...mapped.payload, ...input.payloadPatch };
    const nextChecksum = canonicalChecksum({
      tenantId: input.tenantId,
      idempotencyKey: mapped.idempotencyKey,
      status: input.status,
      payload: mergedPayload,
      version: nextVersion,
    });

    const updatedRes = await this.db.query<RawBatch5Row>(
      `UPDATE ${table}
          SET status = $1,
              payload_json = $2::jsonb,
              audit_checksum = $3,
              version = $4,
              updated_at = NOW()
        WHERE tenant_id = $5 AND id = $6 AND version = $7
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [
        input.status,
        JSON.stringify(mergedPayload),
        nextChecksum,
        nextVersion,
        input.tenantId,
        input.id,
        input.expectedVersion,
      ]
    );
    const updatedRow = updatedRes.rows[0];
    if (!updatedRow) return { ok: false, reason: "version_conflict" };
    return { ok: true, record: mapRow(updatedRow) };
  }

  async deleteBenchmark(tenantId: string, id: string, version: number) {
    const result = await this.db.query(
      `DELETE FROM agentic_human_perf_benchmark_runs_f21
        WHERE tenant_id = $1 AND id = $2 AND version = $3 RETURNING id`,
      [tenantId, id, version]
    );
    return result.rowCount === 1;
  }

  async deleteById(feature: Batch5FeatureKey, tenantId: string, id: string): Promise<boolean> {
    const table = this.tableFor(feature);
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM ${table}
        WHERE tenant_id = $1 AND id = $2
          ${feature === "f25" ? "AND idempotency_key NOT LIKE 'r16/%'" : ""}
       RETURNING id`,
      [tenantId, id]
    );
    return res.rowCount > 0;
  }

  async appendUsageLedger(entry: {
    readonly tenantId: string;
    readonly featureId: string;
    readonly actorId: string;
    readonly operation: "GET" | "POST" | "PATCH" | "DELETE";
    readonly unitsConsumed: number;
    readonly latencyMs: number;
    readonly recordId: string | null;
  }): Promise<void> {
    const auditChecksum = canonicalChecksum(entry);
    await this.db.query(
      `INSERT INTO agentic_human_batch5_usage_ledger
        (tenant_id, feature_id, actor_id, operation, units_consumed, latency_ms, record_id, audit_checksum)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        entry.tenantId,
        entry.featureId,
        entry.actorId,
        entry.operation,
        entry.unitsConsumed,
        entry.latencyMs,
        entry.recordId,
        auditChecksum,
      ]
    );
  }
}
