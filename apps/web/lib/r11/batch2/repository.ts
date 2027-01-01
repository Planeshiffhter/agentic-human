import { PgBatch3Repository } from "../batch3/repository";
import { computeOutboxPartition, signWorkflowOutboxPayload } from "../batch3/domain";
import { canonicalChecksum } from "../crypto";
import type { PgExecutor } from "../db";

export type Batch2FeatureKey = "f06" | "f07" | "f08" | "f09" | "f10";

const FEATURE_TABLES: Readonly<Record<Batch2FeatureKey, string>> = {
  f06: "agentic_human_core_f06_state_f06",
  f07: "agentic_human_core_f07_state_f07",
  f08: "agentic_human_core_f08_state_f08",
  f09: "agentic_human_reliability_incidents_f09",
  f10: "agentic_human_ai_routing_traces_f10",
};

export interface Batch2Record {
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

interface RawBatch2Row extends Record<string, unknown> {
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

function mapRow(row: RawBatch2Row): Batch2Record {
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

export class PgBatch2Repository {
  constructor(private readonly db: PgExecutor) {}

  private tableFor(feature: Batch2FeatureKey): string {
    return FEATURE_TABLES[feature];
  }

  async listByTenant(feature: Batch2FeatureKey, tenantId: string): Promise<readonly Batch2Record[]> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch2Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 ${feature === "f07" ? "AND idempotency_key NOT LIKE 'pair/%'" : ""}
        ORDER BY updated_at DESC
        LIMIT 100`,
      [tenantId]
    );
    return res.rows.map(mapRow);
  }

  async isolationById(tenantId: string, id: string) {
    const result = await this.db.query<RawBatch2Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM agentic_human_core_f08_state_f08
        WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, id]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  }

  async findByIdempotencyKey(
    feature: Batch2FeatureKey,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Batch2Record | null> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch2Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND idempotency_key = $2
        LIMIT 1`,
      [tenantId, idempotencyKey]
    );
    const row = res.rows[0];
    return row ? mapRow(row) : null;
  }

  async lockHandoff(tenantId: string, key: string) {
    const result = await this.db.query<RawBatch2Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM agentic_human_core_f06_state_f06
        WHERE tenant_id = $1 AND idempotency_key = $2 FOR UPDATE`, [tenantId, key]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  }

  async create(
    feature: Batch2FeatureKey,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payload: Record<string, unknown>;
    }
  ): Promise<{ readonly record: Batch2Record; readonly replayed: boolean }> {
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

    const res = await this.db.query<RawBatch2Row>(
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
    feature: Batch2FeatureKey,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status: string;
      readonly payloadPatch: Record<string, unknown>;
      readonly confirmHandoff?: boolean;
    }
  ): Promise<
    | { readonly ok: true; readonly record: Batch2Record }
    | { readonly ok: false; readonly reason: "not_found" | "version_conflict" }
  > {
    const table = this.tableFor(feature);
    const currentRes = await this.db.query<RawBatch2Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND id = $2 ${feature === "f07" ? "AND idempotency_key NOT LIKE 'pair/%'" : ""}
        LIMIT 1`,
      [input.tenantId, input.id]
    );
    const current = currentRes.rows[0];
    if (!current) {
      return { ok: false, reason: "not_found" };
    }
    const mapped = mapRow(current);
    if (feature === "f06" && mapped.idempotencyKey.startsWith("handoff/") !== Boolean(input.confirmHandoff)) {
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

    const updatedRes = await this.db.query<RawBatch2Row>(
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

  async deleteById(
    feature: Batch2FeatureKey,
    tenantId: string,
    id: string
  ): Promise<boolean> {
    const table = this.tableFor(feature);
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM ${table}
        WHERE tenant_id = $1 AND id = $2 ${feature === "f07" ? "AND idempotency_key NOT LIKE 'pair/%'" : ""}${feature === "f06" ? "AND idempotency_key NOT LIKE 'handoff/%'" : ""}
       RETURNING id`,
      [tenantId, id]
    );
    return res.rowCount > 0;
  }

  /**
   * Append-only immutable usage ledger: DELETE on feature records NEVER refunds or deletes ledger entries.
   */
  async rebacReceipt(tenantId:string,id:string) {
    const {rows}=await this.db.query<RawBatch2Row>(
      `SELECT * FROM agentic_human_reliability_incidents_f09
       WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [tenantId,id]
    );
    return rows[0]?mapRow(rows[0]):null;
  }

  async rebacReceipts(tenantId:string,subject:string,object:string){
    const {rows}=await this.db.query<RawBatch2Row>(
      `SELECT * FROM agentic_human_reliability_incidents_f09
       WHERE tenant_id = $1 AND payload_json->>'subject' = $2
         AND payload_json->>'object' = $3 AND payload_json->>'schemaVersion' = '1'
         AND status <> 'deleted' ORDER BY updated_at DESC, id LIMIT 100`,
      [tenantId,subject,object]
    );
    return rows.map(mapRow);
  }

  // Write the existing F13 outbox in the same workspace transaction as the
  // receipt and ledger. Do not send user names or permission tuples downstream.
  async enqueueRebacEvent(row:Batch2Record,eventId:string,eventType:string,secret:string) {
    const {tenantId,id:workflowId,version,status,auditChecksum}=row;
    const deliverySignature=signWorkflowOutboxPayload(tenantId,eventId,eventType,secret);
    const {replayed}=await new PgBatch3Repository(this.db).create("f13",{
      tenantId,idempotencyKey:"R11-F09/"+eventId,status:"enqueued",
      payload:{workflowId,outboxEventId:eventId,eventType,deliverySignature,
        partition:computeOutboxPartition(tenantId,workflowId,16),retryAttempt:0,
        eventData:{version,status,auditChecksum}},
    });
    if(replayed)throw new Error("Duplicate outbox entry");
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
      `INSERT INTO agentic_human_batch2_usage_ledger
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
