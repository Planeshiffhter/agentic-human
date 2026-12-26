import { canonicalChecksum } from "../crypto";
import type { PgExecutor } from "../db";

export type Batch10FeatureKey = "f46" | "f47" | "f48" | "f49" | "f50";

const FEATURE_TABLES: Readonly<Record<Batch10FeatureKey, string>> = {
  f46: "agentic_human_dag_task_decomposers_f46",
  f47: "agentic_human_ephemeral_preview_envs_f47",
  f48: "agentic_human_hermetic_build_caches_f48",
  f49: "agentic_human_yjs_spec_canvases_f49",
  f50: "agentic_human_inline_diff_hunks_f50",
};

export interface Batch10Record {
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

interface RawBatch10Row extends Record<string, unknown> {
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

function mapRow(row: RawBatch10Row): Batch10Record {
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

export class PgBatch10Repository {
  constructor(private readonly db: PgExecutor) {}

  private tableFor(feature: Batch10FeatureKey): string {
    return FEATURE_TABLES[feature];
  }

  async listByTenant(feature: Batch10FeatureKey, tenantId: string): Promise<readonly Batch10Record[]> {
    const table = this.tableFor(feature);
    const payload = feature === "f48" ? "payload_json - 'artifactBase64' AS payload_json" : "payload_json";
    const res = await this.db.query<RawBatch10Row>(
      `SELECT id, tenant_id, idempotency_key, status, ${payload}, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1
          ${feature === "f48" ? "AND payload_json ? 'artifactBase64'" : ""}
        ORDER BY updated_at DESC
        LIMIT 100`,
      [tenantId]
    );
    return res.rows.map(mapRow);
  }

  // A new retry token can point to an existing artifact. Bind every accepted
  // token, including replays, to its record in the same transaction as usage.
  async cacheRetry(tenantId: string, actorId: string, operation: string) {
    const result = await this.db.query<{ record_id: string }>(
      `SELECT record_id FROM agentic_human_batch10_usage_ledger
        WHERE tenant_id = $1 AND actor_id = $2 AND feature_id = 'R11-F48' AND operation = $3
        LIMIT 1`,
      [tenantId, actorId, operation]
    );
    return result.rows[0]?.record_id;
  }

  async findByIdempotencyKey(
    feature: Batch10FeatureKey,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Batch10Record | null> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch10Row>(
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
    feature: Batch10FeatureKey,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payload: Record<string, unknown>;
    }
  ): Promise<{ readonly record: Batch10Record; readonly replayed: boolean }> {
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

    const res = await this.db.query<RawBatch10Row>(
      `INSERT INTO ${table} (tenant_id, idempotency_key, status, payload_json, audit_checksum, version)
       VALUES ($1, $2, $3, $4::jsonb, $5, 1)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [
        input.tenantId,
        input.idempotencyKey,
        input.status,
        JSON.stringify(input.payload),
        auditChecksum,
      ]
    );

    const row = res.rows[0];
    if (!row) {
      const raced = await this.findByIdempotencyKey(
        feature,
        input.tenantId,
        input.idempotencyKey
      );
      if (raced) {
        return { record: raced, replayed: true };
      }
      throw new Error(`Insert into ${table} returned no rows`);
    }
    return { record: mapRow(row), replayed: false };
  }

  async updateOptimistic(
    feature: Batch10FeatureKey,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status?: string;
      readonly payloadPatch: Record<string, unknown>;
    }
  ): Promise<{ readonly status: "updated"; readonly record: Batch10Record } | { readonly status: "conflict" | "not_found" }> {
    const table = this.tableFor(feature);
    const currentRes = await this.db.query<RawBatch10Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND id = $2
        LIMIT 1`,
      [input.tenantId, input.id]
    );

    const currentRow = currentRes.rows[0];
    if (!currentRow) {
      return { status: "not_found" };
    }
    const current = mapRow(currentRow);
    if (feature === "f48" && (current.auditChecksum !== canonicalChecksum({
      tenantId: current.tenantId, idempotencyKey: current.idempotencyKey, status: current.status,
      payload: current.payload, version: current.version,
    }) || Object.keys(input.payloadPatch).length)) return { status: "conflict" };
    if (current.version !== input.expectedVersion) {
      return { status: "conflict" };
    }

    const nextStatus = input.status ?? current.status;
    const nextPayload = { ...current.payload, ...input.payloadPatch };
    const nextVersion = current.version + 1;
    const nextChecksum = canonicalChecksum({
      tenantId: current.tenantId,
      idempotencyKey: current.idempotencyKey,
      status: nextStatus,
      payload: nextPayload,
      version: nextVersion,
    });

    const updatedRes = await this.db.query<RawBatch10Row>(
      `UPDATE ${table}
          SET status = $1,
              payload_json = $2::jsonb,
              audit_checksum = $3,
              version = $4,
              updated_at = NOW()
        WHERE tenant_id = $5 AND id = $6 AND version = $7
        RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [
        nextStatus,
        JSON.stringify(nextPayload),
        nextChecksum,
        nextVersion,
        input.tenantId,
        input.id,
        input.expectedVersion,
      ]
    );

    const updatedRow = updatedRes.rows[0];
    if (!updatedRow) {
      return { status: "conflict" };
    }
    return { status: "updated", record: mapRow(updatedRow) };
  }

  async deleteByTenant(
    feature: Batch10FeatureKey,
    tenantId: string,
    id: string,
    expectedVersion?: number
  ): Promise<boolean> {
    const table = this.tableFor(feature);
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM ${table}
        WHERE tenant_id = $1 AND id = $2 AND ($3::integer IS NULL OR version = $3)
        RETURNING id`,
      [tenantId, id, expectedVersion ?? null]
    );
    return res.rows.length > 0;
  }

  async recordUsageLedger(input: {
    readonly tenantId: string;
    readonly featureId: string;
    readonly actorId: string;
    readonly operation: string;
    readonly unitsConsumed: number;
    readonly latencyMs: number;
    readonly recordId?: string;
  }): Promise<void> {
    const checksum = canonicalChecksum(input);
    await this.db.query(
      `INSERT INTO agentic_human_batch10_usage_ledger
        (tenant_id, feature_id, actor_id, operation, units_consumed, latency_ms, record_id, audit_checksum)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        input.tenantId,
        input.featureId,
        input.actorId,
        input.operation,
        input.unitsConsumed,
        input.latencyMs,
        input.recordId ?? null,
        checksum,
      ]
    );
  }
}
