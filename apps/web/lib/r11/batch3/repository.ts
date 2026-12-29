import { canonicalChecksum } from "../crypto";
import type { PgExecutor } from "../db";

export type Batch3FeatureKey = "f11" | "f12" | "f13" | "f14" | "f15";

const FEATURE_TABLES: Readonly<Record<Batch3FeatureKey, string>> = {
  f11: "agentic_human_telemetry_slo_windows_f11",
  f12: "agentic_human_mcp_tool_invocations_f12",
  f13: "agentic_human_cloudevents_outbox_f13",
  f14: "agentic_human_search_sync_checkpoints_f14",
  f15: "agentic_human_ci_quality_snapshots_f15",
};

export interface Batch3Record {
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

interface RawBatch3Row extends Record<string, unknown> {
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

function mapRow(row: RawBatch3Row): Batch3Record {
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

export class PgBatch3Repository {
  constructor(private readonly db: PgExecutor) {}

  private tableFor(feature: Batch3FeatureKey): string {
    return FEATURE_TABLES[feature];
  }

  async listByTenant(feature: Batch3FeatureKey, tenantId: string): Promise<readonly Batch3Record[]> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch3Row>(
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
    feature: Batch3FeatureKey,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Batch3Record | null> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch3Row>(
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
    feature: Batch3FeatureKey,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payload: Record<string, unknown>;
    }
  ): Promise<{ readonly record: Batch3Record; readonly replayed: boolean }> {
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

    const res = await this.db.query<RawBatch3Row>(
      `INSERT INTO ${table} (tenant_id, idempotency_key, status, payload_json, audit_checksum, version)
       VALUES ($1, $2, $3, $4::jsonb, $5, 1)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at`,
      [input.tenantId, input.idempotencyKey, input.status, JSON.stringify(input.payload), auditChecksum]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error(`Failed to insert record into ${table}`);
    }
    return { record: mapRow(row), replayed: false };
  }

  async updateWithOptimisticLock(
    feature: Batch3FeatureKey,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status: string;
      readonly payloadPatch: Record<string, unknown>;
    }
  ): Promise<
    | { readonly ok: true; readonly record: Batch3Record }
    | { readonly ok: false; readonly reason: "not_found" | "version_conflict" }
  > {
    const table = this.tableFor(feature);
    const currentRes = await this.db.query<RawBatch3Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND id = $2
        LIMIT 1`,
      [input.tenantId, input.id]
    );
    const current = currentRes.rows[0];
    if (!current) {
      return { ok: false, reason: "not_found" };
    }
    const mapped = mapRow(current);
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

    const updatedRes = await this.db.query<RawBatch3Row>(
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
    if (!updatedRow) {
      return { ok: false, reason: "version_conflict" };
    }
    return { ok: true, record: mapRow(updatedRow) };
  }

  async deleteById(feature: Batch3FeatureKey, tenantId: string, id: string): Promise<boolean> {
    const table = this.tableFor(feature);
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM ${table}
        WHERE tenant_id = $1 AND id = $2
       RETURNING id`,
      [tenantId, id]
    );
    return res.rowCount > 0;
  }

  async searchProjects(tenantId:string,actorId:string){
   const {rows}=await this.db.query<{id:string}>(
    `SELECT p.id FROM project p WHERE p.workspace_id=$1 AND
     (p.visibility='workspace' OR EXISTS (
       SELECT 1 FROM project_member pm WHERE pm.workspace_id=p.workspace_id
        AND pm.project_id=p.id AND pm.user_id=$2))
     ORDER BY p.id LIMIT 4097`,[tenantId,actorId]);
   return rows.map(row=>row.id);
  }

  async searchSources(tenantId:string,actorId:string,ids:string[]){
   if(!ids.length)return new Map<string,{id:string;title:string;revision:string}>();
   // Match server/internal/projectaccess for authenticated workspace members.
   // Even workspace owners need explicit membership in private projects.
   const {rows}=await this.db.query<{id:string;title:string;revision:string}>(
     `SELECT i.id,i.title,(extract(epoch from i.updated_at)*1000000)::bigint::text AS revision
      FROM issue i WHERE i.workspace_id=$1 AND i.id=ANY($3::uuid[])
      AND EXISTS (SELECT 1 FROM member m WHERE m.workspace_id=i.workspace_id AND m.user_id=$2
                     AND m.role IN ('member','operator','admin','owner'))
      AND (i.project_id IS NULL OR EXISTS (
        SELECT 1 FROM project p WHERE p.id=i.project_id AND p.workspace_id=i.workspace_id
         AND (p.visibility='workspace' OR EXISTS (
          SELECT 1 FROM project_member pm WHERE pm.workspace_id=i.workspace_id
           AND pm.project_id=p.id AND pm.user_id=$2))))`,[tenantId,actorId,ids]);
   return new Map(rows.map(row=>[row.id,row]));
  }

  async searchHistory(tenantId:string,actorId:string){
   const {rows}=await this.db.query<RawBatch3Row>(
    `SELECT * FROM agentic_human_search_sync_checkpoints_f14
     WHERE tenant_id=$1 AND payload_json->>'actorId'=$2 AND status='completed'
     ORDER BY updated_at DESC,id LIMIT 10`,[tenantId,actorId]);
   return rows.map(mapRow);
  }

  async lockSearch(tenantId:string,id:string){
   const {rows}=await this.db.query<RawBatch3Row>(
    `SELECT * FROM agentic_human_search_sync_checkpoints_f14
     WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,[tenantId,id]);
   return rows[0]?mapRow(rows[0]):null;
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
      `INSERT INTO agentic_human_batch3_usage_ledger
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
