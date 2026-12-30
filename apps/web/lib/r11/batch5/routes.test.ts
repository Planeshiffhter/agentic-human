import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { sha256Hex } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import { Batch5ResilienceController, renderDeterministicReportAst } from "./domain";
import { PgBatch5Repository } from "./repository";
import { createBatch5RouteHandlers } from "./route-factory";

const SIGNING_SECRET = "test-r11-batch5-signing-secret-at-least-32-chars!!";
const ADMIN_API_KEY = "r11_live_batch5_admin_key_999";
const VIEWER_API_KEY = "r11_live_batch5_viewer_key_111";

function createTestEnv() {
  const tables = new Map<string, Record<string, unknown>[]>();
  const ledger: Record<string, unknown>[] = [];
  let seq = 0;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ): Promise<PgQueryResult<T>> {
      const trimmed = sql.trim();
      if (trimmed.startsWith("INSERT INTO agentic_human_batch5_usage_ledger")) {
        ledger.push({
          tenant_id: params[0],
          feature_id: params[1],
          actor_id: params[2],
          operation: params[3],
          units_consumed: params[4],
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
        return { rows: matched as T[], rowCount: matched.length };
      }
      if (trimmed.startsWith("SELECT") && trimmed.includes("AND id = $2")) {
        const matched = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: matched as T[], rowCount: matched.length };
      }
      if (trimmed.startsWith("SELECT")) {
        const matched = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: matched as T[], rowCount: matched.length };
      }
      if (trimmed.startsWith("INSERT INTO")) {
        seq += 1;
        const now = new Date().toISOString();
        const created = {
          id: `b5-rec-${seq}`,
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
            Number(r.version) === Number(params[6])
        );
        if (!target) return { rows: [], rowCount: 0 };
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
        return { rows: [{ id: removed?.id }] as unknown as T[], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const adminHash = sha256Hex(ADMIN_API_KEY);
  const viewerHash = sha256Hex(VIEWER_API_KEY);

  const authLookup: AuthLookupPort = {
    async findApiKeyByLookupHash(lookupHash: string) {
      if (lookupHash === adminHash) {
        return { actorId: "admin-1", tenantId: "tenant-alpha", roles: ["admin"], revoked: false };
      }
      if (lookupHash === viewerHash) {
        return { actorId: "viewer-1", tenantId: "tenant-alpha", roles: ["viewer"], revoked: false };
      }
      return null;
    },
    async findWorkspaceMembership(tenantId: string, actorId: string) {
      if (actorId === "member-session-1" && tenantId === "tenant-alpha") {
        return { roles: ["member"], active: true };
      }
      return null;
    },
  };

  return {
    repo: new PgBatch5Repository(db),
    authLookup,
    signingSecret: SIGNING_SECRET,
    resilience: new Batch5ResilienceController({ maxTokens: 50, refillPerSec: 1 }),
    ledger,
  };
}

describe("Batch 5 Production Routes (R11-F21 through R11-F25)", () => {
  it("fails closed with 401 when unauthenticated and rejects IDOR / viewer POST (403)", async () => {
    const env = createTestEnv();
    const handlers = createBatch5RouteHandlers("f21", env);

    const unauth = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/edge-perf", {
        headers: { "x-tenant-id": "tenant-alpha", "x-actor-roles": "admin" },
      })
    );
    expect(unauth.status).toBe(401);

    const idor = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/edge-perf?tenantId=tenant-beta", {
        headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
      })
    );
    expect(idor.status).toBe(403);

    const viewerPost = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/edge-perf", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VIEWER_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ benchmarkName: "b1", p95BaselineMs: 100, p95OptimizedMs: 50 }),
      })
    );
    expect(viewerPost.status).toBe(403);
  });

  it("computes >=40% latency reduction SLA for R11-F21 and merges CRDT clocks for R11-F22", async () => {
    const env = createTestEnv();
    const f21 = createBatch5RouteHandlers("f21", env);
    const f22 = createBatch5RouteHandlers("f22", env);

    const perfRes = await f21.POST(
      new Request("https://app.example.com/api/v2/r11/edge-perf", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          benchmarkName: "api-edge-cache",
          p95BaselineMs: 200,
          p95OptimizedMs: 100,
          cacheHits: 90,
          cacheMisses: 10,
        }),
      })
    );
    expect(perfRes.status).toBe(201);
    const perfBody = (await perfRes.json()) as {
      record: { status: string; payload: { reductionPercent: number; targetMet: boolean; cacheHitRatio: number } };
    };
    expect(perfBody.record.status).toBe("target_met");
    expect(perfBody.record.payload.reductionPercent).toBe(50);
    expect(perfBody.record.payload.cacheHitRatio).toBe(90);

    const crdtRes = await f22.POST(
      new Request("https://app.example.com/api/v2/r11/crdt-multiplayer", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          documentId: "spec-1",
          localClock: { a: 3, b: 1 },
          remoteClock: { a: 2, b: 5, c: 1 },
          activeEditors: 4,
        }),
      })
    );
    expect(crdtRes.status).toBe(201);
    const crdtBody = (await crdtRes.json()) as {
      record: { payload: { mergedClock: Record<string, number>; snapshotDigest: string } };
    };
    expect(crdtBody.record.payload.mergedClock).toEqual({ a: 3, b: 5, c: 1 });
    expect(crdtBody.record.payload.snapshotDigest).toHaveLength(64);
  });

  it("mints signed BI embed tokens for R11-F23 and HTML-escapes report AST for R11-F24", async () => {
    const env = createTestEnv();
    const f23 = createBatch5RouteHandlers("f23", env);
    const f24 = createBatch5RouteHandlers("f24", env);
    const cookieVal = signSessionCookieValue(
      { actorId: "member-session-1", tenantId: "tenant-alpha", exp: Date.now() + 3600_000 },
      SIGNING_SECRET
    );

    const biRes = await f23.POST(
      new Request("https://app.example.com/api/v2/r11/bi-embed", {
        method: "POST",
        headers: {
          Cookie: `multica_session=${cookieVal}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          dashboardId: "exec-overview",
          viewerScope: "executive",
          ttlSeconds: 600,
        }),
      })
    );
    expect(biRes.status).toBe(201);
    const biBody = (await biRes.json()) as {
      record: { payload: { embedToken: string } };
    };
    expect(biBody.record.payload.embedToken.split(".")).toHaveLength(3);

    const pdfRes = await f24.POST(
      new Request("https://app.example.com/api/v2/r11/pdf-export", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          reportTitle: "Report <script>alert(1)</script>",
          sections: [{ heading: "Metrics", body: "Safe & verified" }],
        }),
      })
    );
    expect(pdfRes.status).toBe(400);
    const manifest = renderDeterministicReportAst({
      reportTitle: "Report <script>alert(1)</script>", brandName: "Example",
      sections: [{ heading: "Metrics", body: "Safe & verified" }],
    });
    expect(manifest.htmlMarkup).not.toContain("<script>");
    expect(manifest.htmlMarkup).toContain("&lt;script&gt;");
    expect(manifest.htmlMarkup).toContain("Safe &amp; verified");
    expect(manifest.renderDigest).toHaveLength(64);
  });

  it("evaluates deterministic sticky feature flags, enforces 409 lock, 429 rate limit, and immutable ledger for R11-F25", async () => {
    const env = createTestEnv();
    const f25 = createBatch5RouteHandlers("f25", env);

    const res1 = await f25.POST(
      new Request("https://app.example.com/api/v2/r11/feature-flags", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          flagKey: "agent-swarm-v2",
          subjectKey: "user-123",
          rolloutPercent: 100,
          variants: ["control", "treatment"],
        }),
      })
    );
    expect(res1.status).toBe(201);
    const body1 = (await res1.json()) as {
      record: { id: string; payload: { enabled: boolean; bucket: number } };
    };
    expect(body1.record.payload.enabled).toBe(true);
    expect(body1.record.payload.bucket).toBeGreaterThanOrEqual(0);
    expect(body1.record.payload.bucket).toBeLessThan(100);

    const conflict = await f25.PATCH(
      new Request("https://app.example.com/api/v2/r11/feature-flags", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: body1.record.id,
          expectedVersion: 5,
          status: "disabled",
        }),
      })
    );
    expect(conflict.status).toBe(409);

    const deleted = await f25.DELETE(
      new Request("https://app.example.com/api/v2/r11/feature-flags", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: body1.record.id }),
      })
    );
    expect(deleted.status).toBe(200);
    expect(env.ledger.length).toBeGreaterThanOrEqual(2);

    const tightHandlers = createBatch5RouteHandlers("f25", {
      ...env,
      resilience: new Batch5ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
    });
    expect(
      (
        await tightHandlers.GET(
          new Request("https://app.example.com/api/v2/r11/feature-flags", {
            headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await tightHandlers.GET(
          new Request("https://app.example.com/api/v2/r11/feature-flags", {
            headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
          })
        )
      ).status
    ).toBe(429);
  });
});

describe("R11-F21 authorized reads and retries", () => {
  it("never reuses a write key for different benchmark input", async () => {
    const env = createTestEnv();
    const api = createBatch5RouteHandlers("f21", env);
    const submit = (cacheHits: number) => api.POST(new Request("https://app.example.com/api/v2/r11/edge-perf", {
      method: "POST",
      headers: { "x-api-key": ADMIN_API_KEY, "Idempotency-Key": "sample" },
      body: JSON.stringify({ benchmarkName: "docs", p95BaselineMs: 120, p95OptimizedMs: 70, cacheHits }),
    }));
    expect((await submit(10)).status).toBe(201);
    expect((await submit(10)).status).toBe(200);
    expect((await submit(11)).status).toBe(409);
    expect(env.ledger).toHaveLength(1);
  });

  it("does not let a generic patch replace measured data or tenant metadata", async () => {
    const env = createTestEnv();
    const api = createBatch5RouteHandlers("f21", env);
    const response = await api.PATCH(new Request("https://app.example.com/api/v2/r11/edge-perf", {
      method: "PATCH",
      headers: { "x-api-key": ADMIN_API_KEY },
      body: JSON.stringify({ id: "9370dfb1-cf01-4fed-80f5-2aff53f9f1a1", expectedVersion: 1,
        status: "active", payloadPatch: { targetMet: true, tenantId: "another" } }),
    }));
    expect(response.status).toBe(400);
    expect(env.ledger).toHaveLength(0);
  });
});

it("denies a conflicting workspace on every edge mutation before parsing a body or charging", async () => {
  const env = createTestEnv();
  const handlers = createBatch5RouteHandlers("f21", env);
  for (const method of ["POST", "PATCH", "DELETE"] as const) {
    const request = new Request("https://app.example.com/api/v2/r11/edge-perf?tenantId=tenant-beta", {
      method, headers: { "x-api-key": ADMIN_API_KEY, "x-workspace-id": "tenant-alpha" },
      body: "{}",
    });
    const response = await handlers[method](request);
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(env.ledger).toHaveLength(0);
});
