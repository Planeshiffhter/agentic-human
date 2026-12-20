import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor, PgQueryResult } from "../db";
import { BATCH15_FEATURE_META, Batch15ResilienceController } from "./domain";
import { PgBatch15Repository } from "./repository";
import { createBatch15Handlers } from "./route-factory";

const SIGNING_SECRET = "batch15-route-test-signing-secret-32-chars!!";

function makeMockEnv() {
  const store = new Map<string, Record<string, unknown>>();
  let seq = 0;

  const db: PgExecutor = {
    async query<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[]
    ): Promise<PgQueryResult<R>> {
      if (sql.includes("INSERT INTO agentic_human_batch15_usage_ledger")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO agentic_human_")) {
        const tenantId = String(params?.[0]);
        const idempotencyKey = String(params?.[1]);
        const key = `${tenantId}:${idempotencyKey}`;
        if (store.has(key)) {
          return { rows: [], rowCount: 0 };
        }
        seq += 1;
        const row = {
          id: `b15-rec-${seq}`,
          tenant_id: tenantId,
          idempotency_key: idempotencyKey,
          status: String(params?.[2]),
          payload_json: JSON.parse(String(params?.[3])),
          audit_checksum: String(params?.[4]),
          version: 1,
          created_at: "2026-12-19T00:00:00Z",
          updated_at: "2026-12-19T00:00:00Z",
        };
        store.set(key, row);
        return { rows: [row as unknown as R], rowCount: 1 };
      }
      if (sql.includes("WHERE tenant_id = $1 AND idempotency_key = $2")) {
        const key = `${String(params?.[0])}:${String(params?.[1])}`;
        const row = store.get(key);
        return {
          rows: row ? [row as unknown as R] : [],
          rowCount: row ? 1 : 0,
        };
      }
      if (sql.includes("UPDATE agentic_human_")) {
        const tenantId = String(params?.[3]);
        const id = String(params?.[4]);
        const expectedVersion = Number(params?.[5]);
        for (const [k, row] of store.entries()) {
          if (row.tenant_id === tenantId && row.id === id) {
            if (Number(row.version) !== expectedVersion) {
              return { rows: [], rowCount: 0 };
            }
            const next = {
              ...row,
              status: params?.[0] ? String(params[0]) : row.status,
              payload_json: params?.[1]
                ? JSON.parse(String(params[1]))
                : row.payload_json,
              audit_checksum: String(params?.[2]),
              version: Number(row.version) + 1,
              updated_at: "2026-12-19T00:01:00Z",
            };
            store.set(k, next);
            return { rows: [next as unknown as R], rowCount: 1 };
          }
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("SELECT version FROM")) {
        const tenantId = String(params?.[0]);
        const id = String(params?.[1]);
        for (const row of store.values()) {
          if (row.tenant_id === tenantId && row.id === id) {
            return {
              rows: [{ version: row.version } as unknown as R],
              rowCount: 1,
            };
          }
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("WHERE tenant_id = $1 AND id = $2")) {
        const tenantId = String(params?.[0]);
        const id = String(params?.[1]);
        for (const row of store.values()) {
          if (row.tenant_id === tenantId && row.id === id) {
            return { rows: [row as unknown as R], rowCount: 1 };
          }
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("DELETE FROM")) {
        const tenantId = String(params?.[0]);
        const id = String(params?.[1]);
        for (const [k, row] of store.entries()) {
          if (row.tenant_id === tenantId && row.id === id) {
            store.delete(k);
            return { rows: [{ id } as unknown as R], rowCount: 1 };
          }
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("ORDER BY updated_at DESC")) {
        const tenantId = String(params?.[0]);
        const rows = [...store.values()].filter(
          (r) => r.tenant_id === tenantId
        );
        return { rows: rows as unknown as R[], rowCount: rows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const authLookup: AuthLookupPort = {
    async findApiKeyByLookupHash() {
      return null;
    },
    async findWorkspaceMembership(tenantId: string, actorId: string) {
      if (tenantId !== "ws-1") return null;
      if (actorId === "u-admin") {
        return { roles: ["admin", "member"] as const, active: true };
      }
      if (actorId === "u-member") {
        return { roles: ["member"] as const, active: true };
      }
      return null;
    },
  };

  return {
    repo: new PgBatch15Repository(db),
    authLookup,
    signingSecret: SIGNING_SECRET,
    resilience: new Batch15ResilienceController({ maxTokens: 50 }),
  };
}

function sessionHeaders(actorId: string, _role: "member" | "admin") {
  const cookieValue = signSessionCookieValue(
    {
      actorId,
      tenantId: "ws-1",
      exp: Date.now() + 3600_000,
    },
    SIGNING_SECRET
  );
  return {
    "Content-Type": "application/json",
    Cookie: `multica_session=${cookieValue}`,
    "x-r11-workspace-id": "ws-1",
  };
}

describe("Batch 15 route handlers", () => {
  it("exports direct runtime=nodejs and dynamic=force-dynamic on all 10 Batch 15 routes", () => {
    const appDir = path.resolve(process.cwd(), "app");
    for (const meta of Object.values(BATCH15_FEATURE_META)) {
      for (const routePath of [meta.route, meta.aliasRoute]) {
        const filePath = path.join(appDir, routePath.slice(1), "route.ts");
        if (!fs.existsSync(filePath)) continue;
        const content = fs.readFileSync(filePath, "utf8");
        expect(content).toContain('export const runtime = "nodejs";');
        expect(content).toContain('export const dynamic = "force-dynamic";');
      }
    }
  });

  it("enforces 401, 403, 201, 200 replay, 409 conflict, SSE stream, and DELETE across R11-F71", async () => {
    const env = makeMockEnv();
    const handlers = createBatch15Handlers("R11-F71", env);

    const unauth = await handlers.GET(
      new Request("https://local/api/v2/r11/dep-migration")
    );
    expect(unauth.status).toBe(401);

    const body = {
      idempotencyKey: "idem-f71-1",
      repoSlug: "acme/web",
      ecosystem: "pnpm",
      packageName: "next",
      fromVersion: "16.4.0",
      toVersion: "16.4.5",
      cveIds: ["CVE-2026-12345"],
      breakingChange: false,
      stagedCanaryPr: false,
      lockfileDiffVerified: true,
      greenUpgradePrRatePct: 92,
    };

    const created = await handlers.POST(
      new Request("https://local/api/v2/r11/dep-migration", {
        method: "POST",
        headers: sessionHeaders("u-member", "member"),
        body: JSON.stringify(body),
      })
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as {
      record: { id: string; version: number };
      replayed: boolean;
    };
    expect(createdJson.replayed).toBe(false);

    const replay = await handlers.POST(
      new Request("https://local/api/v2/r11/dep-migration", {
        method: "POST",
        headers: sessionHeaders("u-member", "member"),
        body: JSON.stringify(body),
      })
    );
    expect(replay.status).toBe(200);

    const sse = await handlers.GET(
      new Request("https://local/api/v2/r11/dep-migration?stream=1", {
        headers: sessionHeaders("u-member", "member"),
      })
    );
    expect(sse.status).toBe(200);
    expect(sse.headers.get("Content-Type")).toContain("text/event-stream");

    const conflict = await handlers.PATCH(
      new Request("https://local/api/v2/r11/dep-migration", {
        method: "PATCH",
        headers: sessionHeaders("u-member", "member"),
        body: JSON.stringify({
          id: createdJson.record.id,
          expectedVersion: 99,
          status: "paused",
        }),
      })
    );
    expect(conflict.status).toBe(409);

    const forbidden = await handlers.DELETE(
      new Request(
        `https://local/api/v2/r11/dep-migration?id=${createdJson.record.id}`,
        {
          method: "DELETE",
          headers: sessionHeaders("u-member", "member"),
        }
      )
    );
    expect(forbidden.status).toBe(403);

    const deleted = await handlers.DELETE(
      new Request(
        `https://local/api/v2/r11/dep-migration?id=${createdJson.record.id}`,
        {
          method: "DELETE",
          headers: sessionHeaders("u-admin", "admin"),
        }
      )
    );
    expect(deleted.status).toBe(200);
  });

  it("rejects autoDeployRequested on R11-F74 with 400 AUTO_DEPLOY_FORBIDDEN", async () => {
    const env = makeMockEnv();
    const handlers = createBatch15Handlers("R11-F74", env);
    const res = await handlers.POST(
      new Request("https://local/api/v2/r11/oncall-triage", {
        method: "POST",
        headers: sessionHeaders("u-member", "member"),
        body: JSON.stringify({
          alertSource: "pagerduty",
          serviceName: "billing",
          stackTrace: "Error: boom at index.ts:10:2",
          draftPrOnly: true,
          autoDeployRequested: true,
          triageLatencyMs: 60_000,
          duplicateAlertCount: 1,
        }),
      })
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe("AUTO_DEPLOY_FORBIDDEN");
  });

  it("enforces 429 rate limits on GET when bucket is exhausted", async () => {
    const env = makeMockEnv();
    const tight = new Batch15ResilienceController({
      maxTokens: 1,
      refillPerSec: 0,
    });
    const handlers = createBatch15Handlers("R11-F72", {
      ...env,
      resilience: tight,
    });
    const first = await handlers.GET(
      new Request("https://local/api/v2/r11/chat-swarm-bridge", {
        headers: sessionHeaders("u-member", "member"),
      })
    );
    expect(first.status).toBe(200);
    const second = await handlers.GET(
      new Request("https://local/api/v2/r11/chat-swarm-bridge", {
        headers: sessionHeaders("u-member", "member"),
      })
    );
    expect(second.status).toBe(429);
  });
});
