import { canonicalChecksum } from "../crypto";
import type { PgExecutor } from "../db";

export type Batch4FeatureKey = "f16" | "f17" | "f18" | "f19" | "f20";

const FEATURE_TABLES: Readonly<Record<Batch4FeatureKey, string>> = {
  f16: "agentic_human_api_key_grants_f16",
  f17: "agentic_human_storage_partition_catalog_f17",
  f18: "agentic_human_security_audit_ledger_f18",
  f19: "agentic_human_onboarding_progress_f19",
  f20: "agentic_human_billing_entitlements_f20",
};

export interface Batch4Record {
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

interface RawBatch4Row extends Record<string, unknown> {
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

function mapRow(row: RawBatch4Row): Batch4Record {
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

export class PgBatch4Repository {
  constructor(private readonly db: PgExecutor) {}

  private tableFor(feature: Batch4FeatureKey): string {
    return FEATURE_TABLES[feature];
  }

  async listByTenant(feature: Batch4FeatureKey, tenantId: string): Promise<readonly Batch4Record[]> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch4Row>(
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
    feature: Batch4FeatureKey,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Batch4Record | null> {
    const table = this.tableFor(feature);
    const res = await this.db.query<RawBatch4Row>(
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
    feature: Batch4FeatureKey,
    input: {
      readonly tenantId: string;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payload: Record<string, unknown>;
    }
  ): Promise<{ readonly record: Batch4Record; readonly replayed: boolean }> {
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

    const res = await this.db.query<RawBatch4Row>(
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
    feature: Batch4FeatureKey,
    input: {
      readonly tenantId: string;
      readonly id: string;
      readonly expectedVersion: number;
      readonly status: string;
      readonly payloadPatch: Record<string, unknown>;
    }
  ): Promise<
    | { readonly ok: true; readonly record: Batch4Record }
    | { readonly ok: false; readonly reason: "not_found" | "version_conflict" }
  > {
    const table = this.tableFor(feature);
    const currentRes = await this.db.query<RawBatch4Row>(
      `SELECT id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version, created_at, updated_at
         FROM ${table}
        WHERE tenant_id = $1 AND id = $2
        LIMIT 1`,
      [input.tenantId, input.id]
    );
    const current = currentRes.rows[0];
    if (!current) return { ok: false, reason: "not_found" };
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

    const updatedRes = await this.db.query<RawBatch4Row>(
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

  async deleteById(feature: Batch4FeatureKey, tenantId: string, id: string): Promise<boolean> {
    const table = this.tableFor(feature);
    const res = await this.db.query<{ id: string }>(
      `DELETE FROM ${table}
        WHERE tenant_id = $1 AND id = $2
       RETURNING id`,
      [tenantId, id]
    );
    return res.rowCount > 0;
  }

  async lockBilling(tenantId: string) {
    await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["billing:" + tenantId]);
  }

  async meteredReceipt(tenantId: string, id: string) {
    const result = await this.db.query<{ id: string; units: number; timestamp: number }>(
      `SELECT l.id, l.units_consumed AS units, floor(extract(epoch FROM l.created_at))::float8 AS timestamp
         FROM agentic_human_batch3_usage_ledger l
         JOIN agentic_human_telemetry_slo_windows_f11 w ON w.tenant_id=l.tenant_id AND w.id::text=l.record_id
        WHERE l.tenant_id=$1 AND l.id=$2 AND l.feature_id='R11-F11' AND l.operation='POST'
          AND l.units_consumed > 0 AND w.payload_json @> '{"schemaVersion":1,"metricsSent":true}'::jsonb
          AND l.created_at BETWEEN now() - interval '23 hours' AND now()`,
      [tenantId, id]
    );
    return result.rows[0];
  }

  async billingOverview(tenantId: string, account: string) {
    const table = this.tableFor("f20");
    const result = await this.db.query<{ payload_json: Record<string, unknown> }>(
      `SELECT payload_json FROM ${table} WHERE tenant_id=$1 AND payload_json->>'account'=$2
          AND payload_json->>'kind'='subscription'
        ORDER BY (payload_json->>'created')::bigint DESC FETCH FIRST ROW WITH TIES`,
      [tenantId, account]
    );
    const states = new Set(result.rows.map(row => row.payload_json.status));
    const status = states.size > 1 ? "ambiguous" : result.rows[0]?.payload_json.status ?? "unknown";
    const invoices = await this.db.query(
      `WITH latest AS (
         SELECT DISTINCT ON (payload_json->>'invoiceId') payload_json AS bill
           FROM ${table} WHERE tenant_id=$1 AND payload_json->>'account'=$2
             AND payload_json->>'kind'='invoice'
          ORDER BY payload_json->>'invoiceId', (payload_json->>'created')::bigint DESC,
                   CASE payload_json->>'status' WHEN 'void' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END
       )
       SELECT bill->>'invoiceId' AS id, bill->>'status' AS status, (bill->>'units')::int AS billed,
          (SELECT coalesce(sum((payload_json->>'units')::int),0)::int FROM ${table}
             WHERE tenant_id=$1 AND payload_json->>'account'=$2 AND payload_json->>'kind'='meter'
               AND (payload_json->>'timestamp')::bigint >= (bill->>'start')::bigint
               AND (payload_json->>'timestamp')::bigint < (bill->>'end')::bigint) AS recorded
         FROM latest ORDER BY (bill->>'created')::bigint DESC LIMIT 20`,
      [tenantId, account]
    );
    return { status, invoices: invoices.rows.map(row => ({ ...row, matched: row.billed === row.recorded })) };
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
      `INSERT INTO agentic_human_batch4_usage_ledger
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
