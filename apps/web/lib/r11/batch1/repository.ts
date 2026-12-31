import type { PgExecutor } from "../db";

export type Batch1FeatureKey = "f01" | "f02" | "f03" | "f04" | "f05";

const TABLE_BY_FEATURE: Readonly<Record<Batch1FeatureKey, string>> = {
  f01: "agentic_human_core_f01_state_f01",
  f02: "agentic_human_core_f02_state_f02",
  f03: "agentic_human_core_f03_state_f03",
  f04: "agentic_human_core_f04_state_f04",
  f05: "agentic_human_core_f05_state_f05",
};

export interface Batch1Record {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payloadJson: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly prevChecksum?: string;
  readonly approvalSeal?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RawRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  status: string;
  payload_json: Record<string, unknown> | string;
  audit_checksum: string;
  version: number;
  prev_checksum?: string;
  approval_seal?: string;
  created_at: string;
  updated_at: string;
}

function mapRow(row: RawRow): Batch1Record {
  const payload =
    typeof row.payload_json === "string"
      ? (JSON.parse(row.payload_json) as Record<string, unknown>)
      : row.payload_json;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    payloadJson: payload,
    auditChecksum: row.audit_checksum,
    version: Number(row.version),
    ...(row.prev_checksum !== undefined ? { prevChecksum: row.prev_checksum } : {}),
    ...(row.approval_seal !== undefined ? { approvalSeal: row.approval_seal } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export interface CreateRecordInput {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payloadJson: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly prevChecksum?: string;
  readonly approvalSeal?: string;
}

export interface UpdateRecordInput {
  readonly id: string;
  readonly tenantId: string;
  readonly expectedVersion: number;
  readonly status: string;
  readonly payloadJson: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly approvalSeal?: string;
}

export class PgBatch1Repository {
  constructor(private readonly db: PgExecutor) {}

  async findByIdempotencyKey(
    feature: Batch1FeatureKey,
    tenantId: string,
    idempotencyKey: string
  ): Promise<Batch1Record | null> {
    const table = TABLE_BY_FEATURE[feature];
    const res = await this.db.query<RawRow>(
      `SELECT * FROM ${table} WHERE tenant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL LIMIT 1`,
      [tenantId, idempotencyKey]
    );
    const row = res.rows[0];
    return row ? mapRow(row) : null;
  }

  async create(
    feature: Batch1FeatureKey,
    input: CreateRecordInput
  ): Promise<Batch1Record> {
    const table = TABLE_BY_FEATURE[feature];
    if (feature === "f04") {
      const res = await this.db.query<RawRow>(
        `INSERT INTO ${table} (id, tenant_id, idempotency_key, status, payload_json, prev_checksum, audit_checksum, version)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 1)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.idempotencyKey,
          input.status,
          JSON.stringify(input.payloadJson),
          input.prevChecksum ?? "GENESIS",
          input.auditChecksum,
        ]
      );
      const row = res.rows[0];
      if (!row) {
        const replay = await this.findByIdempotencyKey(feature, input.tenantId, input.idempotencyKey);
        if (replay) return replay;
        throw new Error("Failed to insert f04 record");
      }
      return mapRow(row);
    }

    if (feature === "f05") {
      const res = await this.db.query<RawRow>(
        `INSERT INTO ${table} (id, tenant_id, idempotency_key, status, payload_json, approval_seal, audit_checksum, version)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 1)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [
          input.id,
          input.tenantId,
          input.idempotencyKey,
          input.status,
          JSON.stringify(input.payloadJson),
          input.approvalSeal ?? "",
          input.auditChecksum,
        ]
      );
      const row = res.rows[0];
      if (!row) {
        const replay = await this.findByIdempotencyKey(feature, input.tenantId, input.idempotencyKey);
        if (replay) return replay;
        throw new Error("Failed to insert f05 record");
      }
      return mapRow(row);
    }

    const res = await this.db.query<RawRow>(
      `INSERT INTO ${table} (id, tenant_id, idempotency_key, status, payload_json, audit_checksum, version)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, 1)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [
        input.id,
        input.tenantId,
        input.idempotencyKey,
        input.status,
        JSON.stringify(input.payloadJson),
        input.auditChecksum,
      ]
    );
    const row = res.rows[0];
    if (!row) {
      const replay = await this.findByIdempotencyKey(feature, input.tenantId, input.idempotencyKey);
      if (replay) return replay;
      throw new Error(`Failed to insert ${feature} record`);
    }
    return mapRow(row);
  }

  async lockReplay(tenant: string): Promise<number> {
    await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended('r11-replay/' || $1::text, 0))", [tenant]);
    const head = await this.db.query<{ version: number }>(
      "SELECT version FROM agentic_human_core_f04_state_f04 WHERE tenant_id=$1 ORDER BY version DESC LIMIT 1",
      [tenant],
    );
    return head.rows[0]?.version ?? 0;
  }

  async replayPage(tenant: string, before: number) {
    const page = await this.db.query<RawRow & { valid: boolean }>(
      `SELECT e.*, e.audit_checksum = r11_replay_digest(e)
               AND e.deleted_at IS NULL AND e.updated_at = e.created_at
               AND CASE WHEN e.version = 1 THEN e.prev_checksum = 'GENESIS'
                        ELSE e.prev_checksum = p.audit_checksum END AS valid
         FROM agentic_human_core_f04_state_f04 e
         LEFT JOIN agentic_human_core_f04_state_f04 p
           ON p.tenant_id = e.tenant_id AND p.version = e.version - 1
        WHERE e.tenant_id = $1 AND e.version < $2::bigint
        ORDER BY e.version DESC LIMIT 51`,
      [tenant, before],
    );
    if (page.rows.some((row, i) => !row.valid || (i > 0 && row.version !== page.rows[i - 1]!.version - 1))) {
      return null;
    }
    return { items: page.rows.slice(0, 50).map(mapRow), next: page.rows.length > 50 ? page.rows[49]!.version : null };
  }

  async listByTenant(
    feature: Batch1FeatureKey,
    tenantId: string,
    limit = 50
  ): Promise<readonly Batch1Record[]> {
    const table = TABLE_BY_FEATURE[feature];
    const safeLimit = Math.max(1, Math.min(limit, 200));
    const res = await this.db.query<RawRow>(
      `SELECT * FROM ${table} WHERE tenant_id = $1 AND deleted_at IS NULL ${feature === "f01" ? "AND id NOT LIKE 'checkpoint/%'" : ""} ORDER BY updated_at DESC LIMIT $2`,
      [tenantId, safeLimit]
    );
    return res.rows.map(mapRow);
  }

  async availableTasks(tenantId: string, pool: string): Promise<readonly Batch1Record[]> {
    // Filter before limiting so a busy pool cannot hide another pool's work.
    const rows = await this.db.query<RawRow>(
      `SELECT * FROM agentic_human_core_f02_state_f02
       WHERE tenant_id = $1 AND deleted_at IS NULL AND payload_json->>'agentPool' = $2
         AND (status = 'queued' OR (status = 'active'
           AND (payload_json->'lease'->>'expiresAt')::bigint <= extract(epoch from clock_timestamp()) * 1000))
       ORDER BY CASE payload_json->>'priority' WHEN 'critical' THEN 0 WHEN 'high' THEN 1
         WHEN 'normal' THEN 2 ELSE 3 END, created_at, id LIMIT 50`,
      [tenantId, pool]
    );
    return rows.rows.map(mapRow);
  }

  async notifyBoard(tenantId: string) {
    await this.db.query("SELECT pg_notify('r11_rooms', $1)", ["f02/" + tenantId]);
  }

  async getById(
    feature: Batch1FeatureKey,
    tenantId: string,
    id: string
  ): Promise<Batch1Record | null> {
    const table = TABLE_BY_FEATURE[feature];
    const res = await this.db.query<RawRow>(
      `SELECT * FROM ${table} WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1`,
      [tenantId, id]
    );
    const row = res.rows[0];
    return row ? mapRow(row) : null;
  }

  async updateWithOptimisticLock(
    feature: Batch1FeatureKey,
    input: UpdateRecordInput
  ): Promise<{ ok: true; record: Batch1Record } | { ok: false; reason: "NOT_FOUND" | "CONFLICT" }> {
    const table = TABLE_BY_FEATURE[feature];
    const existing = await this.getById(feature, input.tenantId, input.id);
    if (!existing) {
      return { ok: false, reason: "NOT_FOUND" };
    }
    if (existing.version !== input.expectedVersion) {
      return { ok: false, reason: "CONFLICT" };
    }

    if (feature === "f05" && input.approvalSeal) {
      const res = await this.db.query<RawRow>(
        `UPDATE ${table}
         SET status = $1, payload_json = $2::jsonb, approval_seal = $3, audit_checksum = $4, version = version + 1, updated_at = NOW()
         WHERE tenant_id = $5 AND id = $6 AND version = $7 AND deleted_at IS NULL
         RETURNING *`,
        [
          input.status,
          JSON.stringify(input.payloadJson),
          input.approvalSeal,
          input.auditChecksum,
          input.tenantId,
          input.id,
          input.expectedVersion,
        ]
      );
      const updated = res.rows[0];
      if (!updated) return { ok: false, reason: "CONFLICT" };
      return { ok: true, record: mapRow(updated) };
    }

    const res = await this.db.query<RawRow>(
      `UPDATE ${table}
       SET status = $1, payload_json = $2::jsonb, audit_checksum = $3, version = version + 1, updated_at = NOW()
       WHERE tenant_id = $4 AND id = $5 AND version = $6 AND deleted_at IS NULL
       RETURNING *`,
      [
        input.status,
        JSON.stringify(input.payloadJson),
        input.auditChecksum,
        input.tenantId,
        input.id,
        input.expectedVersion,
      ]
    );
    const updated = res.rows[0];
    if (!updated) return { ok: false, reason: "CONFLICT" };
    return { ok: true, record: mapRow(updated) };
  }

  /**
   * Soft-deletes the trace/record while preserving immutable usage ledgers (never refunds budgets).
   */
  async softDelete(
    feature: Batch1FeatureKey,
    tenantId: string,
    id: string
  ): Promise<boolean> {
    const table = TABLE_BY_FEATURE[feature];
    const res = await this.db.query(
      `UPDATE ${table}
       SET deleted_at = NOW(), status = 'deleted', updated_at = NOW()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         ${feature === "f05" ? "AND status = 'pending' AND id NOT LIKE 'dispatch/%'" : ""}`,
      [tenantId, id]
    );
    return res.rowCount > 0;
  }

  /**
   * Immutable usage accounting ledger for R11-F02 (append-only, never decremented on delete).
   */
  async recordImmutableUsage(
    ledgerId: string,
    tenantId: string,
    resourceId: string,
    unitsConsumed: number
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO agentic_human_core_f02_usage_ledger (id, tenant_id, resource_id, units_consumed)
       VALUES ($1, $2, $3, $4)`,
      [ledgerId, tenantId, resourceId, Math.max(0, Math.floor(unitsConsumed))]
    );
  }
}
