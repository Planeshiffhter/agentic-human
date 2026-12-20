import { describe, expect, it } from "vitest";
import type { PgExecutor } from "../db";
import { PgBatch9Repository } from "./repository";

interface StoredRow {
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
  const ledger: unknown[][] = [];
  let seq = 0;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (normalized.startsWith("INSERT INTO agentic_human_batch9_usage_ledger")) {
        ledger.push([...params]);
        return { rows: [] as T[], rowCount: 1 };
      }

      const fromMatch = normalized.match(/(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i);
      const table = fromMatch?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (normalized.startsWith("SELECT") && normalized.includes("idempotency_key = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: found as unknown as T[], rowCount: found.length };
      }

      if (normalized.startsWith("SELECT") && normalized.includes("id = $2")) {
        const found = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: found as unknown as T[], rowCount: found.length };
      }

      if (normalized.startsWith("SELECT")) {
        const found = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: found as unknown as T[], rowCount: found.length };
      }

      if (normalized.startsWith("INSERT INTO")) {
        seq += 1;
        const now = new Date().toISOString();
        const row: StoredRow = {
          id: `60000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row] as unknown as T[], rowCount: 1 };
      }

      if (normalized.startsWith("UPDATE")) {
        const idx = rows.findIndex(
          (r) =>
            r.tenant_id === params[4] &&
            r.id === params[5] &&
            r.version === Number(params[6])
        );
        if (idx === -1) return { rows: [] as T[], rowCount: 0 };
        const existing = rows[idx]!;
        const updated: StoredRow = {
          ...existing,
          status: String(params[0]),
          payload_json: JSON.parse(String(params[1])) as Record<string, unknown>,
          audit_checksum: String(params[2]),
          version: Number(params[3]),
          updated_at: new Date().toISOString(),
        };
        rows[idx] = updated;
        return { rows: [updated] as unknown as T[], rowCount: 1 };
      }

      if (normalized.startsWith("DELETE FROM")) {
        const idx = rows.findIndex((r) => r.tenant_id === params[0] && r.id === params[1]);
        if (idx === -1) return { rows: [] as T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed!.id }] as unknown as T[], rowCount: 1 };
      }

      return { rows: [] as T[], rowCount: 0 };
    },
  };

  return { db, ledger };
}

describe("PgBatch9Repository (R11-F41..F45)", () => {
  it("enforces idempotency, tenant isolation, optimistic locking, and immutable usage ledger", async () => {
    const { db, ledger } = createFakePgExecutor();
    const repo = new PgBatch9Repository(db);

    const first = await repo.create("f41", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-cascade-1",
      status: "cascade_optimal",
      payload: { taskKind: "lint", selectedTier: "small" },
    });
    expect(first.replayed).toBe(false);
    expect(first.record.version).toBe(1);

    const replayed = await repo.create("f41", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-cascade-1",
      status: "cascade_optimal",
      payload: { taskKind: "lint", selectedTier: "small" },
    });
    expect(replayed.replayed).toBe(true);
    expect(replayed.record.id).toBe(first.record.id);

    const otherTenantRows = await repo.listByTenant("f41", "tenant-b");
    expect(otherTenantRows).toHaveLength(0);

    const conflict = await repo.updateOptimistic("f41", {
      tenantId: "tenant-a",
      id: first.record.id,
      expectedVersion: 99,
      payloadPatch: { verified: true },
    });
    expect(conflict.status).toBe("conflict");

    const updated = await repo.updateOptimistic("f41", {
      tenantId: "tenant-a",
      id: first.record.id,
      expectedVersion: 1,
      status: "verified",
      payloadPatch: { verified: true },
    });
    expect(updated.status).toBe("updated");
    if (updated.status === "updated") {
      expect(updated.record.version).toBe(2);
      expect(updated.record.status).toBe("verified");
    }

    await repo.recordUsageLedger({
      tenantId: "tenant-a",
      featureId: "R11-F41",
      actorId: "actor-1",
      operation: "create",
      unitsConsumed: 1,
      latencyMs: 6.4,
      recordId: first.record.id,
    });
    expect(ledger).toHaveLength(1);

    const crossTenantDelete = await repo.deleteByTenant("f41", "tenant-b", first.record.id);
    expect(crossTenantDelete).toBe(false);

    const deleted = await repo.deleteByTenant("f41", "tenant-a", first.record.id);
    expect(deleted).toBe(true);
    expect(ledger).toHaveLength(1);
  });
});
