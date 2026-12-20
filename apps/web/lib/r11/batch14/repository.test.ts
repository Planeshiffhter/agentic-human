import { describe, expect, it } from "vitest";
import type { PgExecutor } from "../db";
import { PgBatch14Repository } from "./repository";

function createInMemoryExecutor(): PgExecutor {
  const rows = new Map<string, Record<string, unknown>>();
  let seq = 1;

  return {
    async query<T = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ) {
      const norm = sql.replace(/\s+/g, " ").trim();
      if (norm.startsWith("INSERT INTO agentic_human_batch14_usage_ledger")) {
        return { rows: [] as T[], rowCount: 1 };
      }
      if (norm.startsWith("INSERT INTO")) {
        const [tenantId, idempotencyKey, status, payloadStr, auditChecksum] = params;
        for (const existing of rows.values()) {
          if (
            existing.tenant_id === tenantId &&
            existing.idempotency_key === idempotencyKey
          ) {
            return { rows: [] as T[], rowCount: 0 };
          }
        }
        const id = `b14-${seq++}`;
        const now = new Date().toISOString();
        const row = {
          id,
          tenant_id: tenantId,
          idempotency_key: idempotencyKey,
          status,
          payload_json: JSON.parse(String(payloadStr)),
          audit_checksum: auditChecksum,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.set(id, row);
        return { rows: [row as T], rowCount: 1 };
      }
      if (norm.includes("WHERE tenant_id = $1 AND idempotency_key = $2")) {
        const [tenantId, idempotencyKey] = params;
        const found = [...rows.values()].find(
          (r) => r.tenant_id === tenantId && r.idempotency_key === idempotencyKey
        );
        return { rows: found ? [found as T] : [], rowCount: found ? 1 : 0 };
      }
      if (norm.startsWith("SELECT version FROM")) {
        const [tenantId, id] = params;
        const r = rows.get(String(id));
        if (!r || r.tenant_id !== tenantId) return { rows: [], rowCount: 0 };
        return { rows: [{ version: r.version } as T], rowCount: 1 };
      }
      if (norm.startsWith("UPDATE")) {
        const [status, payloadStr, auditChecksum, tenantId, id, expectedVersion] = params;
        const r = rows.get(String(id));
        if (!r || r.tenant_id !== tenantId || Number(r.version) !== Number(expectedVersion)) {
          return { rows: [], rowCount: 0 };
        }
        const next = {
          ...r,
          status: status ?? r.status,
          payload_json: payloadStr ? JSON.parse(String(payloadStr)) : r.payload_json,
          audit_checksum: auditChecksum,
          version: Number(r.version) + 1,
          updated_at: new Date().toISOString(),
        };
        rows.set(String(id), next);
        return { rows: [next as T], rowCount: 1 };
      }
      if (norm.startsWith("DELETE")) {
        const [tenantId, id] = params;
        const r = rows.get(String(id));
        if (!r || r.tenant_id !== tenantId) return { rows: [], rowCount: 0 };
        rows.delete(String(id));
        return { rows: [{ id: r.id } as T], rowCount: 1 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };
}

describe("PgBatch14Repository", () => {
  it("supports atomic idempotency, optimistic lock conflict detection, delete, and usage ledger", async () => {
    const repo = new PgBatch14Repository(createInMemoryExecutor());

    const first = await repo.createIdempotent("R11-F66", {
      tenantId: "tenant-1",
      idempotencyKey: "f66-k1",
      status: "active",
      payloadJson: { solver: "z3" },
      auditChecksum: "a".repeat(64),
    });
    expect(first.replayed).toBe(false);

    const replay = await repo.createIdempotent("R11-F66", {
      tenantId: "tenant-1",
      idempotencyKey: "f66-k1",
      status: "active",
      payloadJson: { solver: "z3" },
      auditChecksum: "a".repeat(64),
    });
    expect(replay.replayed).toBe(true);
    expect(replay.record.id).toBe(first.record.id);

    const conflict = await repo.updateOptimistic("R11-F66", {
      tenantId: "tenant-1",
      id: first.record.id,
      expectedVersion: 5,
      status: "completed",
      auditChecksum: "b".repeat(64),
    });
    expect(conflict.kind).toBe("conflict");

    const updated = await repo.updateOptimistic("R11-F66", {
      tenantId: "tenant-1",
      id: first.record.id,
      expectedVersion: 1,
      status: "completed",
      auditChecksum: "c".repeat(64),
    });
    expect(updated.kind).toBe("ok");

    await repo.recordUsageLedger({
      tenantId: "tenant-1",
      featureId: "R11-F66",
      operation: "update",
      units: 1,
      latencyMs: 2.5,
      actorId: "actor-1",
      metadata: {},
    });

    expect(await repo.deleteById("R11-F66", "tenant-1", first.record.id)).toBe(true);
    expect(await repo.deleteById("R11-F66", "tenant-1", first.record.id)).toBe(false);
  });
});
