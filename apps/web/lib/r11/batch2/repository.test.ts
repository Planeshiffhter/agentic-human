import { describe, expect, it } from "vitest";
import type { PgExecutor, PgQueryResult } from "../db";
import { PgBatch2Repository } from "./repository";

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
  let seq = 0;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ): Promise<PgQueryResult<T>> {
      const trimmed = sql.trim();

      if (trimmed.startsWith("INSERT INTO agentic_human_batch2_usage_ledger")) {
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
        return { rows: [], rowCount: 1 };
      }

      const tableMatch = /(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i.exec(trimmed);
      const table = tableMatch?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (trimmed.startsWith("SELECT") && trimmed.includes("idempotency_key = $2")) {
        const matched = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: matched as unknown as T[], rowCount: matched.length };
      }

      if (trimmed.startsWith("SELECT") && trimmed.includes("AND id = $2")) {
        const matched = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: matched as unknown as T[], rowCount: matched.length };
      }

      if (trimmed.startsWith("SELECT")) {
        const matched = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: matched as unknown as T[], rowCount: matched.length };
      }

      if (trimmed.startsWith("INSERT INTO")) {
        seq += 1;
        const now = new Date().toISOString();
        const created: StoredRow = {
          id: `rec-${seq}`,
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.push(created);
        return { rows: [created] as unknown as T[], rowCount: 1 };
      }

      if (trimmed.startsWith("UPDATE")) {
        const target = rows.find(
          (r) =>
            r.tenant_id === params[4] &&
            r.id === params[5] &&
            r.version === Number(params[6])
        );
        if (!target) {
          return { rows: [], rowCount: 0 };
        }
        target.status = String(params[0]);
        target.payload_json = JSON.parse(String(params[1])) as Record<string, unknown>;
        target.audit_checksum = String(params[2]);
        target.version = Number(params[3]);
        target.updated_at = new Date().toISOString();
        return { rows: [target] as unknown as T[], rowCount: 1 };
      }

      if (trimmed.startsWith("DELETE FROM")) {
        const idx = rows.findIndex((r) => r.tenant_id === params[0] && r.id === params[1]);
        if (idx === -1) return { rows: [], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed!.id }] as unknown as T[], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
  };

  return { db, ledger };
}

describe("PgBatch2Repository", () => {
  it("isolates records by tenant and replays idempotent writes", async () => {
    const { db } = createFakePgExecutor();
    const repo = new PgBatch2Repository(db);

    const first = await repo.create("f06", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-1",
      status: "active",
      payload: { sourceRepo: "a/b" },
    });
    expect(first.replayed).toBe(false);
    expect(first.record.version).toBe(1);

    const replay = await repo.create("f06", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-1",
      status: "active",
      payload: { sourceRepo: "a/b" },
    });
    expect(replay.replayed).toBe(true);
    expect(replay.record.id).toBe(first.record.id);

    const otherTenantRows = await repo.listByTenant("f06", "tenant-b");
    expect(otherTenantRows).toHaveLength(0);
  });

  it("enforces optimistic locking and preserves immutable usage ledger on delete", async () => {
    const { db, ledger } = createFakePgExecutor();
    const repo = new PgBatch2Repository(db);

    const created = await repo.create("f10", {
      tenantId: "tenant-a",
      idempotencyKey: "idem-f10",
      status: "routed",
      payload: { selectedModelId: "balanced-pro" },
    });

    await repo.appendUsageLedger({
      tenantId: "tenant-a",
      featureId: "R11-F10",
      actorId: "actor-1",
      operation: "POST",
      unitsConsumed: 1,
      latencyMs: 4.2,
      recordId: created.record.id,
    });

    const conflict = await repo.updateWithOptimisticLock("f10", {
      tenantId: "tenant-a",
      id: created.record.id,
      expectedVersion: 99,
      status: "completed",
      payloadPatch: {},
    });
    expect(conflict).toEqual({ ok: false, reason: "version_conflict" });

    const okUpdate = await repo.updateWithOptimisticLock("f10", {
      tenantId: "tenant-a",
      id: created.record.id,
      expectedVersion: 1,
      status: "completed",
      payloadPatch: { reviewed: true },
    });
    expect(okUpdate.ok).toBe(true);
    if (okUpdate.ok) {
      expect(okUpdate.record.version).toBe(2);
    }

    const deleted = await repo.deleteById("f10", "tenant-a", created.record.id);
    expect(deleted).toBe(true);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.units_consumed).toBe(1);
  });
});
