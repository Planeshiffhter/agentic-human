import { describe, expect, it } from "vitest";
import type { AuthLookupPort, R11Role } from "../auth-guard";
import { sha256Hex } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import { TenantResilienceController } from "./domain";
import { PgBatch1Repository } from "./repository";
import { createBatch1RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch1-test-signing-secret-with-32-plus-characters";

function createTestHarness(maxReqPerWindow = 50) {
  const rowsByTable = new Map<string, Array<Record<string, unknown>>>();
  const usageLedger: Array<Record<string, unknown>> = [];

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ): Promise<PgQueryResult<T>> {
      if (sql.includes("agentic_human_core_f02_usage_ledger")) {
        usageLedger.push({
          id: params[0],
          tenant_id: params[1],
          resource_id: params[2],
          units_consumed: params[3],
        });
        return { rows: [], rowCount: 1 };
      }
      const tableMatch = sql.match(/agentic_human_core_f0[1-5]_state_f0[1-5]/);
      const table = tableMatch?.[0] ?? "unknown";
      const list = rowsByTable.get(table) ?? [];
      rowsByTable.set(table, list);

      if (sql.startsWith("INSERT INTO")) {
        const isF04 = table.includes("f04");
        const isF05 = table.includes("f05");
        const row: Record<string, unknown> = {
          id: params[0],
          tenant_id: params[1],
          idempotency_key: params[2],
          status: params[3],
          payload_json: JSON.parse(String(params[4])),
          ...(isF04 ? { prev_checksum: params[5], audit_checksum: params[6] } : {}),
          ...(isF05 ? { approval_seal: params[5], audit_checksum: params[6] } : {}),
          ...(!isF04 && !isF05 ? { audit_checksum: params[5] } : {}),
          version: 1,
          deleted_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        list.push(row);
        return { rows: [row] as unknown as readonly T[], rowCount: 1 };
      }

      if (sql.includes("idempotency_key = $2")) {
        const found = list.find(
          (r) =>
            r.tenant_id === params[0] &&
            r.idempotency_key === params[1] &&
            r.deleted_at === null
        );
        return { rows: (found ? [found] : []) as unknown as readonly T[], rowCount: found ? 1 : 0 };
      }

      if (sql.includes("WHERE tenant_id = $1 AND id = $2")) {
        const found = list.find(
          (r) => r.tenant_id === params[0] && r.id === params[1] && r.deleted_at === null
        );
        return { rows: (found ? [found] : []) as unknown as readonly T[], rowCount: found ? 1 : 0 };
      }

      if (sql.startsWith("SELECT * FROM")) {
        const matched = list.filter((r) => r.tenant_id === params[0] && r.deleted_at === null);
        return { rows: matched as unknown as readonly T[], rowCount: matched.length };
      }

      if (sql.includes("SET deleted_at = NOW()")) {
        const found = list.find(
          (r) => r.tenant_id === params[0] && r.id === params[1] && r.deleted_at === null
        );
        if (!found) return { rows: [], rowCount: 0 };
        found.deleted_at = new Date().toISOString();
        found.status = "deleted";
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE")) {
        const hasSeal = sql.includes("approval_seal = $3");
        const tenantId = hasSeal ? params[4] : params[3];
        const id = hasSeal ? params[5] : params[4];
        const expectedVersion = hasSeal ? params[6] : params[5];
        const found = list.find(
          (r) =>
            r.tenant_id === tenantId &&
            r.id === id &&
            r.version === expectedVersion &&
            r.deleted_at === null
        );
        if (!found) return { rows: [], rowCount: 0 };
        found.status = params[0];
        found.payload_json = JSON.parse(String(params[1]));
        if (hasSeal) {
          found.approval_seal = params[2];
          found.audit_checksum = params[3];
        } else {
          found.audit_checksum = params[2];
        }
        found.version = Number(found.version) + 1;
        found.updated_at = new Date().toISOString();
        return { rows: [found] as unknown as readonly T[], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
  };

  const authLookup: AuthLookupPort = {
    async findApiKeyByLookupHash(hash: string) {
      if (hash === sha256Hex("admin-key")) {
        const roles: readonly R11Role[] = ["admin"];
        return { tenantId: "tenant-1", actorId: "admin-1", roles, revoked: false };
      }
      if (hash === sha256Hex("operator-key")) {
        const roles: readonly R11Role[] = ["operator"];
        return { tenantId: "tenant-1", actorId: "op-1", roles, revoked: false };
      }
      return null;
    },
    async findWorkspaceMembership() {
      return null;
    },
  };

  const resilience = new TenantResilienceController(maxReqPerWindow, 60_000, 5, 30_000);
  const repo = new PgBatch1Repository(db);
  return {
    deps: { repo, authLookup, signingSecret: TEST_SECRET, resilience },
    usageLedger,
  };
}

describe("Batch 1 Next.js App Router Export Contracts", () => {
  const ALLOWED = new Set(["GET", "POST", "PATCH", "DELETE", "OPTIONS"]);

  it("route factory exports only allowed HTTP handler methods for F01–F05", () => {
    const { deps } = createTestHarness();
    for (const key of ["f01", "f02", "f03", "f04", "f05"] as const) {
      const handlers = createBatch1RouteHandlers(key, deps);
      for (const exp of Object.keys(handlers)) {
        expect(ALLOWED.has(exp)).toBe(true);
      }
      expect(typeof handlers.GET).toBe("function");
      expect(typeof handlers.POST).toBe("function");
      expect(typeof handlers.PATCH).toBe("function");
      expect(typeof handlers.DELETE).toBe("function");
    }
  });
});

describe("Batch 1 REST API Positive & Negative Coverage (R11-F01 to R11-F05)", () => {
  it("R11-F01: rejects cyclic DAG with 400, supports idempotent create, SSE stream, and 409 conflict", async () => {
    const { deps } = createTestHarness();
    const handlers = createBatch1RouteHandlers("f01", deps);

    // Negative: cyclic DAG -> 400
    const cyclicRes = await handlers.POST(
      new Request("https://example.com/api/v2/r11/sync-hub", {
        method: "POST",
        headers: { "x-api-key": "operator-key", "content-type": "application/json" },
        body: JSON.stringify({
          roomId: "r-1",
          documentTitle: "Cycle Spec",
          nodes: ["a", "b"],
          edges: [
            { from: "a", to: "b" },
            { from: "b", to: "a" },
          ],
        }),
      })
    );
    expect(cyclicRes.status).toBe(400);

    // Positive: valid DAG create -> 201 + idempotent replay -> 200
    const body = JSON.stringify({
      roomId: "r-1",
      documentTitle: "Valid Spec",
      nodes: ["a", "b"],
      edges: [{ from: "a", to: "b" }],
    });
    const createdRes = await handlers.POST(
      new Request("https://example.com/api/v2/r11/sync-hub", {
        method: "POST",
        headers: {
          "x-api-key": "operator-key",
          "content-type": "application/json",
          "idempotency-key": "f01-idem-1",
        },
        body,
      })
    );
    expect(createdRes.status).toBe(201);
    const createdJson = (await createdRes.json()) as { item: { id: string; version: number } };

    const replayRes = await handlers.POST(
      new Request("https://example.com/api/v2/r11/sync-hub", {
        method: "POST",
        headers: {
          "x-api-key": "operator-key",
          "content-type": "application/json",
          "idempotency-key": "f01-idem-1",
        },
        body,
      })
    );
    expect(replayRes.status).toBe(200);

    // Positive: SSE stream
    const sseRes = await handlers.GET(
      new Request("https://example.com/api/v2/r11/sync-hub", {
        headers: { "x-api-key": "operator-key", accept: "text/event-stream" },
      })
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    // Negative: stale optimistic lock -> 409
    const conflictRes = await handlers.PATCH(
      new Request("https://example.com/api/v2/r11/sync-hub", {
        method: "PATCH",
        headers: { "x-api-key": "operator-key", "content-type": "application/json" },
        body: JSON.stringify({
          id: createdJson.item.id,
          expectedVersion: 99,
          status: "completed",
        }),
      })
    );
    expect(conflictRes.status).toBe(409);
  });

  it("R11-F02: records immutable usage ledger and preserves it on DELETE", async () => {
    const { deps, usageLedger } = createTestHarness();
    const handlers = createBatch1RouteHandlers("f02", deps);

    const createdRes = await handlers.POST(
      new Request("https://example.com/api/v2/r11/task-board", {
        method: "POST",
        headers: { "x-api-key": "admin-key", "content-type": "application/json", "idempotency-key": "swarm-task" },
        body: JSON.stringify({
          taskTitle: "Run swarm migration",
          agentPool: "rust-pool",
          estimatedUnits: 400,
        }),
      })
    );
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { item: { id: string } };
    expect(usageLedger).toHaveLength(1);

    const delRes = await handlers.DELETE(
      new Request("https://example.com/api/v2/r11/task-board", {
        method: "DELETE",
        headers: { "x-api-key": "admin-key", "content-type": "application/json" },
        body: JSON.stringify({ id: created.item.id }),
      })
    );
    expect(delRes.status).toBe(200);
    expect(usageLedger).toHaveLength(1);
    expect(usageLedger[0]?.units_consumed).toBe(400);
  });

  it("R11-F03 & R11-F04: enforce 401 on spoofed headers, 403 on cross-tenant, and 429 on rate limit", async () => {
    const { deps } = createTestHarness(1);
    const f03 = createBatch1RouteHandlers("f03", deps);
    const f04 = createBatch1RouteHandlers("f04", deps);

    // 401 on spoofed-only headers
    const unauth = await f03.GET(
      new Request("https://example.com/api/v2/r11/co-editing-presence", {
        headers: { "x-tenant-id": "tenant-1", "x-actor-roles": "owner" },
      })
    );
    expect(unauth.status).toBe(401);

    // 403 on cross-tenant query
    const crossTenant = await f03.GET(
      new Request("https://example.com/api/v2/r11/co-editing-presence?tenantId=tenant-2", {
        headers: { "x-api-key": "operator-key" },
      })
    );
    expect(crossTenant.status).toBe(403);

    // 201 on F04 valid replay entry, then 429 on second call (maxReqPerWindow=1)
    const okF04 = await f04.POST(
      new Request("https://example.com/api/v2/r11/execution-replay", {
        method: "POST",
        headers: { "x-api-key": "operator-key", "idempotency-key": "annotation-1", "content-type": "application/json" },
        body: JSON.stringify({
          runId: "run-99",
          stepSummary: "Verified auth guard",
          sourceSpans: [{ file: "auth-guard.ts", startLine: 1, endLine: 10 }],
          confidence: 0.99,
        }),
      })
    );
    expect(okF04.status).toBe(201);

    const rateLimited = await f04.GET(
      new Request("https://example.com/api/v2/r11/execution-replay", {
        headers: { "x-api-key": "operator-key" },
      })
    );
    expect(rateLimited.status).toBe(429);
  });

  it("R11-F05 reserves runner receipts and refuses scope edits or decision erasure", async () => {
    const { deps } = createTestHarness();
    const handlers = createBatch1RouteHandlers("f05", deps);
    const call = (method: "POST" | "PATCH" | "DELETE", body: object, key = "review-one") =>
      handlers[method](new Request("https://example.com/api/v2/r11/approval-queues", {
        method, headers: { "x-api-key": "admin-key", "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify(body),
      }));
    const policy = { toolName: "inspect", requestedScope: "repo:read", rationale: "Verify", policyNodes: ["read"] };
    const reserved = "dispatch/11111111-1111-4111-8111-111111111111";
    expect((await call("POST", policy, reserved)).status).toBe(400);
    expect((await call("DELETE", { id: reserved })).status).toBe(409);
    expect((await call("PATCH", { id: reserved, expectedVersion: 1, status: "approved" })).status).toBe(409);
    expect((await call("POST", { ...policy, protocol: "r11.connected-apps.v1" })).status).toBe(400);
    const created = await call("POST", policy);
    expect(created.status).toBe(201);
    const { item: { id } } = await created.json();
    expect((await call("POST", { ...policy, requestedScope: "repo:write" })).status).toBe(409);
    const approve = { id, expectedVersion: 1, status: "approved" };
    expect((await call("PATCH", { ...approve, payloadPatch: { requestedScope: "repo:write" } })).status).toBe(409);
    expect((await call("PATCH", approve)).status).toBe(200);
    expect((await call("DELETE", { id })).status).toBe(409);
    expect((await call("PATCH", { ...approve, status: "rejected", expectedVersion: 2 })).status).toBe(409);
  });

  it("R11-F05: blocks non-admin approvals with 403 and seals admin approvals via HMAC-SHA256 without exposing secret", async () => {
    const { deps } = createTestHarness();
    const handlers = createBatch1RouteHandlers("f05", deps);

    // Operator cannot directly approve -> 403
    const forbidden = await handlers.POST(
      new Request("https://example.com/api/v2/r11/approval-queues", {
        method: "POST",
        headers: { "x-api-key": "operator-key", "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "deploy_prod",
          requestedScope: "prod:write",
          rationale: "Release",
          policyNodes: ["check", "approve"],
          policyEdges: [{ from: "check", to: "approve" }],
          decision: "approved",
        }),
      })
    );
    expect(forbidden.status).toBe(403);

    // Admin can approve -> 201 with HMAC seal and zero plaintext secret leak
    const approved = await handlers.POST(
      new Request("https://example.com/api/v2/r11/approval-queues", {
        method: "POST",
        headers: { "x-api-key": "admin-key", "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "deploy_prod",
          requestedScope: "prod:write",
          rationale: "Release",
          policyNodes: ["check", "approve"],
          policyEdges: [{ from: "check", to: "approve" }],
          decision: "approved",
        }),
      })
    );
    expect(approved.status).toBe(201);
    const rawText = await approved.text();
    expect(rawText).not.toContain(TEST_SECRET);
    const parsed = JSON.parse(rawText) as { item: { approvalSeal?: string } };
    expect(parsed.item.approvalSeal).toMatch(/^[0-9a-f]{64}$/);
  });
});
