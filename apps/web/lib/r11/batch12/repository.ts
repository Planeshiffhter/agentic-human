import type { PgExecutor } from "../db";
import type { Batch12FeatureId } from "./domain";

export interface Batch12RecordRow {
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

interface RawBatch12Row extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  status: string;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  version: number;
  created_at: string;
  updated_at: string;
}

const FEATURE_TABLE_MAP: Readonly<Record<Batch12FeatureId, string>> = {
  "R11-F56": "agentic_human_sandbox_egress_firewalls_f56",
  "R11-F57": "agentic_human_sovereign_k8s_runners_f57",
  "R11-F58": "agentic_human_ast_conflict_resolvers_f58",
  "R11-F59": "agentic_human_stacked_pr_queues_f59",
  "R11-F60": "agentic_human_cross_repo_refactors_f60",
};

function mapRow(row: RawBatch12Row): Batch12RecordRow {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    idempotencyKey: String(row.idempotency_key),
    status: String(row.status),
    payloadJson: row.payload_json,
    auditChecksum: String(row.audit_checksum),
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class PgBatch12Repository {
  constructor(private readonly db: PgExecutor) {}

  private tableFor(featureId: Batch12FeatureId): string {
    return FEATURE_TABLE_MAP[featureId];
  }

  async listByTenant(
    featureId: Batch12FeatureId,
    tenantId: string,
    limit = 50
  ): Promise<readonly Batch12RecordRow[]> {
    const table = this.tableFor(featureId);
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const result = await this.db.query<RawBatch12Row>(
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
    featureId: Batch12FeatureId,
    tenantId: string,
    id: string
  ): Promise<Batch12RecordRow | null> {
    const table = this.tableFor(featureId);
    const result = await this.db.query<RawBatch12Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
       FROM ${table}
       WHERE tenant_id = $1 AND id = $2
       LIMIT 1`,
      [tenantId, id]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  }

  async createIdempotent(
    featureId: Batch12FeatureId,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payloadJson: Record<string, unknown>;
      readonly auditChecksum: string;
    }
  ): Promise<{ readonly record: Batch12RecordRow; readonly replayed: boolean }> {
    const table = this.tableFor(featureId);
    const inserted = await this.db.query<RawBatch12Row>(
      `INSERT INTO ${table} (tenant_id, idempotency_key, status, payload_json, audit_checksum)
       VALUES ($1, $2, $3, $4::jsonb, $5)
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
    if (inserted.rows[0]) {
      return { record: mapRow(inserted.rows[0]), replayed: false };
    }

    const existing = await this.db.query<RawBatch12Row>(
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
    featureId: Batch12FeatureId,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status?: string;
      readonly payloadJson?: Record<string, unknown>;
      readonly auditChecksum: string;
    }
  ): Promise<
    | { readonly kind: "ok"; readonly record: Batch12RecordRow }
    | { readonly kind: "not_found" }
    | { readonly kind: "conflict"; readonly currentVersion: number }
  > {
    const table = this.tableFor(featureId);
    const existing = await this.getById(featureId, input.tenantId, input.id);
    if (!existing) {
      return { kind: "not_found" };
    }
    if (existing.version !== input.expectedVersion) {
      return { kind: "conflict", currentVersion: existing.version };
    }

    const nextStatus = input.status ?? existing.status;
    const nextPayload = input.payloadJson ?? existing.payloadJson;

    const updated = await this.db.query<RawBatch12Row>(
      `UPDATE ${table}
       SET status = $3,
           payload_json = $4::jsonb,
           audit_checksum = $5,
           version = version + 1,
           updated_at = NOW()
       WHERE tenant_id = $1 AND id = $2 AND version = $6
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [
        input.tenantId,
        input.id,
        nextStatus,
        JSON.stringify(nextPayload),
        input.auditChecksum,
        input.expectedVersion,
      ]
    );

    if (!updated.rows[0]) {
      const latest = await this.getById(featureId, input.tenantId, input.id);
      return {
        kind: "conflict",
        currentVersion: latest?.version ?? input.expectedVersion + 1,
      };
    }
    return { kind: "ok", record: mapRow(updated.rows[0]) };
  }

  async deleteById(
    featureId: Batch12FeatureId,
    tenantId: string,
    id: string
  ): Promise<boolean> {
    const table = this.tableFor(featureId);
    const deleted = await this.db.query<{ id: string }>(
      `DELETE FROM ${table}
       WHERE tenant_id = $1 AND id = $2
       RETURNING id`,
      [tenantId, id]
    );
    return deleted.rows.length > 0;
  }

  async recordUsageLedger(entry: {
    readonly tenantId: string;
    readonly featureId: Batch12FeatureId;
    readonly operation: string;
    readonly units: number;
    readonly latencyMs: number;
    readonly actorId: string;
    readonly metadata: Record<string, unknown>;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO agentic_human_batch12_usage_ledger
         (tenant_id, feature_id, operation, units, latency_ms, actor_id, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        entry.tenantId,
        entry.featureId,
        entry.operation,
        entry.units,
        entry.latencyMs,
        entry.actorId,
        JSON.stringify(entry.metadata),
      ]
    );
  }
}
