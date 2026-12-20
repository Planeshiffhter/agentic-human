import { describe, expect, it } from "vitest";
import type { PgExecutor } from "../db";
import { PgBatch12Repository } from "./repository";

interface FakeRow {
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

function createFakePg(): { db: PgExecutor; ledgerCount: () => number } {
  const tables = new Map<string, FakeRow[]>();
  const ledger: unknown[] = [];
  let seq = 0;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ) {
      const norm = sql.replace(/\s+/g, " ").trim();
      if (norm.startsWith("INSERT INTO agentic_human_batch12_usage_ledger")) {
        ledger.push(params);
        return { rows: [] as readonly T[], rowCount: 1 };
      }

      const match = norm.match(
        /(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i
      );
      const table = match?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (norm.startsWith("INSERT INTO")) {
        const tenantId = String(params[0]);
        const idempotencyKey = String(params[1]);
        const dup = rows.find(
          (r) => r.tenant_id === tenantId && r.idempotency_key === idempotencyKey
        );
        if (dup) {
          return { rows: [] as readonly T[], rowCount: 0 };
        }
        seq += 1;
        const now = new Date().toISOString();
        const row: FakeRow = {
          id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
          tenant_id: tenantId,
          idempotency_key: idempotencyKey,
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row] as unknown as readonly T[], rowCount: 1 };
      }

      if (norm.startsWith("SELECT") && norm.includes("idempotency_key = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }

      if (norm.startsWith("SELECT") && norm.includes("id = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.id === params[1]
        );
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }

      if (norm.startsWith("SELECT")) {
        const found = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }

      if (norm.startsWith("UPDATE")) {
        const target = rows.find(
          (r) =>
            r.tenant_id === params[0] &&
            r.id === params[1] &&
            r.version === Number(params[5])
        );
        if (!target) {
          return { rows: [] as readonly T[], rowCount: 0 };
        }
        target.status = String(params[2]);
        target.payload_json = JSON.parse(String(params[3])) as Record<
          string,
          unknown
        >;
        target.audit_checksum = String(params[4]);
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target] as unknown as readonly T[], rowCount: 1 };
      }

      if (norm.startsWith("DELETE FROM")) {
        const idx = rows.findIndex(
          (r) => r.tenant_id === params[0] && r.id === params[1]
        );
        if (idx === -1) return { rows: [] as readonly T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return {
          rows: [{ id: removed!.id }] as unknown as readonly T[],
          rowCount: 1,
        };
      }

      throw new Error(`Unhandled SQL in test stub: ${norm}`);
    },
  };

  return { db, ledgerCount: () => ledger.length };
}

describe("PgBatch12Repository (R11-F56..F60)", () => {
  it("enforces tenant isolation, atomic idempotency replay, optimistic locking 409, delete, and immutable usage ledger", async () => {
    const { db, ledgerCount } = createFakePg();
    const repo = new PgBatch12Repository(db);

    const created = await repo.createIdempotent("R11-F56", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-f56-1",
      status: "active",
      payloadJson: { sandboxId: "sbx-1" },
      auditChecksum: "a".repeat(64),
    });
    expect(created.replayed).toBe(false);
    expect(created.record.version).toBe(1);

    const replay = await repo.createIdempotent("R11-F56", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-f56-1",
      status: "active",
      payloadJson: { sandboxId: "sbx-1" },
      auditChecksum: "a".repeat(64),
    });
    expect(replay.replayed).toBe(true);
    expect(replay.record.id).toBe(created.record.id);

    // Tenant isolation
    const crossTenant = await repo.listByTenant("R11-F56", "tenant-b");
    expect(crossTenant).toHaveLength(0);

    // Optimistic locking conflict
    const conflict = await repo.updateOptimistic("R11-F56", {
      tenantId: "tenant-a",
      id: created.record.id,
      expectedVersion: 99,
      status: "paused",
      auditChecksum: "b".repeat(64),
    });
    expect(conflict.kind).toBe("conflict");

    // Optimistic locking success
    const updated = await repo.updateOptimistic("R11-F56", {
      tenantId: "tenant-a",
      id: created.record.id,
      expectedVersion: 1,
      status: "completed",
      auditChecksum: "c".repeat(64),
    });
    expect(updated.kind).toBe("ok");
    if (updated.kind === "ok") {
      expect(updated.record.version).toBe(2);
      expect(updated.record.status).toBe("completed");
    }

    await repo.recordUsageLedger({
      tenantId: "tenant-a",
      featureId: "R11-F56",
      operation: "create",
      units: 1,
      latencyMs: 3.1,
      actorId: "actor-1",
      metadata: { replayed: false },
    });
    expect(ledgerCount()).toBe(1);

    const deleted = await repo.deleteById(
      "R11-F56",
      "tenant-a",
      created.record.id
    );
    expect(deleted).toBe(true);
    // Ledger remains immutable after delete
    expect(ledgerCount()).toBe(1);
  });
});
