import type { Item } from "./import-source";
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

  async lockArchive(tenantId:string,id:string):Promise<Batch4Record|null>{
    const result=await this.db.query<RawBatch4Row>(
      `SELECT * FROM ${this.tableFor("f17")} WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,[tenantId,id]);
    return result.rows[0]?mapRow(result.rows[0]):null;
  }

  async importHistory(tenant: string, actor: string) {
    const rows = await this.db.query<RawBatch4Row>(
      `SELECT * FROM agentic_human_onboarding_progress_f19
       WHERE tenant_id=$1 AND idempotency_key LIKE 'job:%' AND payload_json->>'owner'=$2 ORDER BY updated_at DESC LIMIT 25`,
      [tenant, actor],
    );
    return rows.rows.map(mapRow);
  }

  async lockImport(tenant: string, id: string) {
    const rows = await this.db.query<RawBatch4Row>(
      `SELECT * FROM agentic_human_onboarding_progress_f19
       WHERE tenant_id = $1 AND id = $2 AND idempotency_key LIKE 'job:%' FOR UPDATE`,
      [tenant, id],
    );
    return rows.rows[0] ? mapRow(rows.rows[0]) : null;
  }

  // The surrounding R11 transaction covers source IDs, issue numbers, job
  // progress and usage. Serialize same-workspace batches across different jobs.
  async beginImportBatch(tenant: string) {
    await this.db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,19))",
      ["f19:" + tenant],
    );
  }

  async importIssue(tenant: string, actor: string, source: string, item: Item) {
    const idempotencyKey = "map:" + canonicalChecksum([source, item.id]);
    const digest = canonicalChecksum(item);
    const existing = await this.findByIdempotencyKey(
      "f19",
      tenant,
      idempotencyKey,
    );
    if (existing) {
      const { tenantId, status, payload, version, auditChecksum } = existing;
      if (
        tenantId !== tenant ||
        status !== "mapped" ||
        auditChecksum !==
          canonicalChecksum({
            tenantId,
            idempotencyKey,
            status,
            payload,
            version,
          })
      )
        throw Error("Mapping corrupted");
      if (payload.digest !== digest)
        return { outcome: "SOURCE_CHANGED" as const };
      // IDs previously created by other importers are private to their author.
      return {
        outcome: "duplicate" as const,
        issueId: payload.owner === actor ? String(payload.issueId) : null,
      };
    }
    const result = await this.db.query<{ id: string }>(
      `WITH counter AS (UPDATE workspace SET issue_counter=issue_counter+1
          WHERE id=$1 RETURNING issue_counter)
       INSERT INTO issue(workspace_id,number,title,description,priority,status,creator_type,creator_id)
        SELECT $1,issue_counter,$2,$3,$4,'backlog','member',$5 FROM counter RETURNING id`,
      [tenant, item.title, item.description, item.priority, actor],
    );
    const issueId = result.rows[0]?.id;
    if (!issueId) throw Error("Issue insert failed");
    const saved = await this.create("f19", {
      tenantId: tenant,
      idempotencyKey,
      status: "mapped",
      payload: { owner: actor, issueId, digest },
    });
    if (saved.replayed) throw Error("Concurrent mapping");
    return { outcome: "created" as const, issueId };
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

  async lockGrant(tenantId:string,id:string) {
    const {rows}=await this.db.query<RawBatch4Row>(
     `SELECT * FROM agentic_human_api_key_grants_f16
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
