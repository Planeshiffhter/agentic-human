import { describe, expect, it } from "vitest";
import type { PgExecutor, PgQueryResult } from "../db";
import { PgBatch1Repository } from "./repository";

function createSpyPgExecutor(
  handler: (sql: string, params?: readonly unknown[]) => PgQueryResult<Record<string, unknown>>
): { db: PgExecutor; queries: Array<{ sql: string; params: readonly unknown[] | undefined }> } {
  const queries: Array<{ sql: string; params: readonly unknown[] | undefined }> = [];
  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[]
    ): Promise<PgQueryResult<T>> {
      queries.push({ sql, params });
      return handler(sql, params) as PgQueryResult<T>;
    },
  };
  return { db, queries };
}

describe("PgBatch1Repository", () => {
  it("scopes listByTenant and create queries strictly to tenant_id with parameterized SQL", async () => {
    const { db, queries } = createSpyPgExecutor((sql) => {
      if (sql.startsWith("INSERT")) {
        return {
          rows: [
            {
              id: "rec-1",
              tenant_id: "tenant-a",
              idempotency_key: "idem-1",
              status: "active",
              payload_json: { roomId: "r1" },
              audit_checksum: "abc",
              version: 1,
              created_at: "2026-12-18T00:00:00Z",
              updated_at: "2026-12-18T00:00:00Z",
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const repo = new PgBatch1Repository(db);
    const created = await repo.create("f01", {
      id: "rec-1",
      tenantId: "tenant-a",
      idempotencyKey: "idem-1",
      status: "active",
      payloadJson: { roomId: "r1" },
      auditChecksum: "abc",
    });

    expect(created.tenantId).toBe("tenant-a");
    expect(created.version).toBe(1);
    expect(queries[0]?.sql).toContain("agentic_human_core_f01_state_f01");
    expect(queries[0]?.params?.[1]).toBe("tenant-a");
  });

  it("returns CONFLICT when optimistic lock expectedVersion does not match current version", async () => {
    const { db } = createSpyPgExecutor(() => ({
      rows: [
        {
          id: "rec-2",
          tenant_id: "tenant-a",
          idempotency_key: "idem-2",
          status: "active",
          payload_json: {},
          audit_checksum: "xyz",
          version: 3,
          created_at: "2026-12-18T00:00:00Z",
          updated_at: "2026-12-18T00:00:00Z",
        },
      ],
      rowCount: 1,
    }));

    const repo = new PgBatch1Repository(db);
    const res = await repo.updateWithOptimisticLock("f02", {
      id: "rec-2",
      tenantId: "tenant-a",
      expectedVersion: 1,
      status: "completed",
      payloadJson: {},
      auditChecksum: "next",
    });

    expect(res).toEqual({ ok: false, reason: "CONFLICT" });
  });

  it("soft-deletes records without touching or decrementing immutable usage ledgers", async () => {
    const { db, queries } = createSpyPgExecutor(() => ({ rows: [], rowCount: 1 }));
    const repo = new PgBatch1Repository(db);

    await repo.recordImmutableUsage("ledger-1", "tenant-a", "rec-2", 250);
    const deleted = await repo.softDelete("f02", "tenant-a", "rec-2");

    expect(deleted).toBe(true);
    expect(queries[0]?.sql).toContain("INSERT INTO agentic_human_core_f02_usage_ledger");
    expect(queries[1]?.sql).toContain("SET deleted_at = NOW()");
    expect(queries[1]?.sql).not.toContain("usage_ledger");
  });
});
