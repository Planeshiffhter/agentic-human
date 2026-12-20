import type { PgExecutor } from "../db";
import type { Batch16FeatureId } from "./domain";

export interface Batch16Record {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payloadJson: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const TABLE_BY_FEATURE: Readonly<Record<Batch16FeatureId, string>> = {
  "R11-F76": "agentic_human_finops_velocity_f76",
  "R11-F77": "agentic_human_swarm_marketplace_f77",
  "R11-F78": "agentic_human_oss_bounty_swarms_f78",
  "R11-F79": "agentic_human_openweight_economics_f79",
  "R11-F80": "agentic_human_autonomous_nl_exec_f80",
};

function mapRow(row: Record<string, unknown>): Batch16Record {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    idempotencyKey: String(row.idempotency_key),
    status: String(row.status),
    payloadJson:
      typeof row.payload_json === "string"
        ? (JSON.parse(row.payload_json) as Record<string, unknown>)
        : ((row.payload_json as Record<string, unknown> | null) ?? {}),
    auditChecksum: String(row.audit_checksum),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class PgBatch16Repository {
  constructor(private readonly db: PgExecutor) {}

  async listByTenant(
    featureId: Batch16FeatureId,
    tenantId: string,
    limit = 50
  ): Promise<readonly Batch16Record[]> {
    const table = TABLE_BY_FEATURE[featureId];
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const result = await this.db.query<Record<string, unknown>>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
       FROM ${table}
       WHERE tenant_id = $1
       ORDER BY updated_at DESC
       LIMIT $2`,
      [tenantId, safeLimit]
    );
    return result.rows.map(mapRow);
  }

  async getById(
    featureId: Batch16FeatureId,
    tenantId: string,
    id: string
  ): Promise<Batch16Record | null> {
    const table = TABLE_BY_FEATURE[featureId];
    const result = await this.db.query<Record<string, unknown>>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
       FROM ${table}
       WHERE tenant_id = $1 AND id = $2
       LIMIT 1`,
      [tenantId, id]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  }

  async createIdempotent(
    featureId: Batch16FeatureId,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payloadJson: Record<string, unknown>;
      readonly auditChecksum: string;
    }
  ): Promise<{ readonly record: Batch16Record; readonly replayed: boolean }> {
    const table = TABLE_BY_FEATURE[featureId];
    const insertResult = await this.db.query<Record<string, unknown>>(
      `INSERT INTO ${table} (tenant_id, idempotency_key, status, payload_json, audit_checksum, version)
       VALUES ($1, $2, $3, $4::jsonb, $5, 1)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [
        input.tenantId,
        input.idempotencyKey,
        input.status,
        JSON.stringify(input.payloadJson),
        input.auditChecksum,
      ]
    );

    if (insertResult.rows[0]) {
      return { record: mapRow(insertResult.rows[0]), replayed: false };
    }

    const existing = await this.db.query<Record<string, unknown>>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
       FROM ${table}
       WHERE tenant_id = $1 AND idempotency_key = $2
       LIMIT 1`,
      [input.tenantId, input.idempotencyKey]
    );

    if (!existing.rows[0]) {
      throw new Error(`Idempotent replay lookup failed for ${featureId}`);
    }
    return { record: mapRow(existing.rows[0]), replayed: true };
  }

  async updateOptimistic(
    featureId: Batch16FeatureId,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status?: string;
      readonly payloadJson?: Record<string, unknown>;
      readonly auditChecksum: string;
    }
  ): Promise<
    | { readonly kind: "ok"; readonly record: Batch16Record }
    | { readonly kind: "not_found" }
    | { readonly kind: "conflict"; readonly currentVersion: number }
  > {
    const table = TABLE_BY_FEATURE[featureId];
    const updated = await this.db.query<Record<string, unknown>>(
      `UPDATE ${table}
       SET status = COALESCE($1, status),
           payload_json = COALESCE($2::jsonb, payload_json),
           audit_checksum = $3,
           version = version + 1,
           updated_at = NOW()
       WHERE tenant_id = $4 AND id = $5 AND version = $6
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [
        input.status ?? null,
        input.payloadJson ? JSON.stringify(input.payloadJson) : null,
        input.auditChecksum,
        input.tenantId,
        input.id,
        input.expectedVersion,
      ]
    );

    if (updated.rows[0]) {
      return { kind: "ok", record: mapRow(updated.rows[0]) };
    }

    const probe = await this.db.query<{ version: number }>(
      `SELECT version FROM ${table} WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
      [input.tenantId, input.id]
    );
    if (!probe.rows[0]) {
      return { kind: "not_found" };
    }
    return { kind: "conflict", currentVersion: Number(probe.rows[0].version) };
  }

  async deleteById(
    featureId: Batch16FeatureId,
    tenantId: string,
    id: string
  ): Promise<boolean> {
    const table = TABLE_BY_FEATURE[featureId];
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM ${table} WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenantId, id]
    );
    return res.rows.length > 0;
  }

  async recordUsageLedger(input: {
    readonly tenantId: string;
    readonly featureId: Batch16FeatureId;
    readonly operation: string;
    readonly units: number;
    readonly latencyMs: number;
    readonly actorId: string;
    readonly metadata: Record<string, unknown>;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO agentic_human_batch16_usage_ledger
         (tenant_id, feature_id, operation, units, latency_ms, actor_id, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        input.tenantId,
        input.featureId,
        input.operation,
        input.units,
        input.latencyMs,
        input.actorId,
        JSON.stringify(input.metadata),
      ]
    );
  }
}
