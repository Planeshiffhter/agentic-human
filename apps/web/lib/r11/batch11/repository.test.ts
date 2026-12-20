import { describe, expect, it } from "vitest";
import type { PgExecutor } from "../db";
import { PgBatch11Repository, type Batch11FeatureKey } from "./repository";

interface StoredRow extends Record<string, unknown> {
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

function createFakePgExecutor() {
  const tables = new Map<string, StoredRow[]>();
  const ledger: Record<string, unknown>[] = [];
  let seq = 1;

  function rowsFor(table: string): StoredRow[] {
    const existing = tables.get(table);
    if (existing) return existing;
    const created: StoredRow[] = [];
    tables.set(table, created);
    return created;
  }

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (normalized.startsWith("INSERT INTO agentic_human_batch11_usage_ledger")) {
        ledger.push({
          tenant_id: params[0],
          feature_id: params[1],
          actor_id: params[2],
          operation: params[3],
          units_consumed: params[4],
          latency_ms: params[5],
          record_id: params[6],
          audit_checksum: params[7],
        });
        return { rows: [] as readonly T[], rowCount: 1 };
      }

      const tableMatch = /(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i.exec(normalized);
      const table = tableMatch?.[1] ?? "unknown";
      const rows = rowsFor(table);

      if (normalized.startsWith("SELECT") && normalized.includes("idempotency_key = $2")) {
        const found = rows.filter((r) => r.tenant_id === params[0] && r.idempotency_key === params[1]);
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }

      if (normalized.startsWith("SELECT") && normalized.includes("AND id = $2")) {
        const found = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }

      if (normalized.startsWith("SELECT")) {
        const found = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }

      if (normalized.startsWith("INSERT INTO")) {
        const tenantId = String(params[0]);
        const idempotencyKey = String(params[1]);
        if (rows.some((r) => r.tenant_id === tenantId && r.idempotency_key === idempotencyKey)) {
          return { rows: [] as readonly T[], rowCount: 0 };
        }
        const now = new Date().toISOString();
        const row: StoredRow = {
          id: `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
          tenant_id: tenantId,
          idempotency_key: idempotencyKey,
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.unshift(row);
        return { rows: [row] as unknown as readonly T[], rowCount: 1 };
      }

      if (normalized.startsWith("UPDATE")) {
        const [status, payloadJson, checksum, version, tenantId, id, expectedVersion] = params;
        const target = rows.find(
          (r) => r.tenant_id === tenantId && r.id === id && r.version === Number(expectedVersion)
        );
        if (!target) {
          return { rows: [] as readonly T[], rowCount: 0 };
        }
        target.status = String(status);
        target.payload_json = JSON.parse(String(payloadJson)) as Record<string, unknown>;
        target.audit_checksum = String(checksum);
        target.version = Number(version);
        target.updated_at = new Date().toISOString();
        return { rows: [target] as unknown as readonly T[], rowCount: 1 };
      }

      if (normalized.startsWith("DELETE FROM")) {
        const [tenantId, id] = params;
        const idx = rows.findIndex((r) => r.tenant_id === tenantId && r.id === id);
        if (idx === -1) return { rows: [] as readonly T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed!.id }] as unknown as readonly T[], rowCount: 1 };
      }

      throw new Error(`Unhandled SQL in fake PgExecutor: ${normalized}`);
    },
  };

  return { db, ledger };
}

describe("PgBatch11Repository (R11-F51..F55)", () => {
  const features: readonly Batch11FeatureKey[] = ["f51", "f52", "f53", "f54", "f55"];

  it("enforces tenant isolation, idempotent create replay, optimistic locking 409, delete, and usage ledger", async () => {
    const { db, ledger } = createFakePgExecutor();
    const repo = new PgBatch11Repository(db);

    for (const feature of features) {
      const created = await repo.create(feature, {
        tenantId: "tenant-alpha",
        idempotencyKey: `idem-${feature}-1`,
        status: "active",
        payload: { feature },
      });
      expect(created.replayed).toBe(false);
      expect(created.record.version).toBe(1);
      expect(created.record.auditChecksum).toMatch(/^[a-f0-9]{64}$/);

      const replayed = await repo.create(feature, {
        tenantId: "tenant-alpha",
        idempotencyKey: `idem-${feature}-1`,
        status: "active",
        payload: { feature },
      });
      expect(replayed.replayed).toBe(true);
      expect(replayed.record.id).toBe(created.record.id);

      const tenantBetaList = await repo.listByTenant(feature, "tenant-beta");
      expect(tenantBetaList).toHaveLength(0);

      const updated = await repo.updateOptimistic(feature, {
        tenantId: "tenant-alpha",
        id: created.record.id,
        expectedVersion: 1,
        status: "verified",
        payloadPatch: { verified: true },
      });
      expect(updated.status).toBe("updated");
      if (updated.status === "updated") {
        expect(updated.record.version).toBe(2);
      }

      const stale = await repo.updateOptimistic(feature, {
        tenantId: "tenant-alpha",
        id: created.record.id,
        expectedVersion: 1,
        payloadPatch: { stale: true },
      });
      expect(stale.status).toBe("conflict");

      const wrongTenantDelete = await repo.deleteByTenant(feature, "tenant-beta", created.record.id);
      expect(wrongTenantDelete).toBe(false);

      const deleted = await repo.deleteByTenant(feature, "tenant-alpha", created.record.id);
      expect(deleted).toBe(true);
    }

    await repo.recordUsageLedger({
      tenantId: "tenant-alpha",
      featureId: "R11-F55",
      actorId: "user-1",
      operation: "create",
      unitsConsumed: 1,
      latencyMs: 3.1,
    });
    expect(ledger).toHaveLength(1);
  });
});
