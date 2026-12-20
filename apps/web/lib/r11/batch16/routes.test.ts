import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor, PgQueryResult } from "../db";
import { BATCH16_FEATURE_META, Batch16ResilienceController } from "./domain";
import { PgBatch16Repository } from "./repository";
import { createBatch16Handlers } from "./route-factory";

const SIGNING_SECRET = "batch16-route-test-signing-secret-32-chars!!";

function makeMockEnv() {
  const store = new Map<string, Record<string, unknown>>();
  let seq = 0;

  const db: PgExecutor = {
    async query<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[]
    ): Promise<PgQueryResult<R>> {
      if (sql.includes("INSERT INTO agentic_human_batch16_usage_ledger")) {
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
          id: `b16-rec-${seq}`,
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
    repo: new PgBatch16Repository(db),
    authLookup,
    signingSecret: SIGNING_SECRET,
    resilience: new Batch16ResilienceController({ maxTokens: 50 }),
  };
}

function sessionHeaders(actorId: string) {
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

describe("Batch 16 route handlers", () => {
  it("exports direct runtime=nodejs and dynamic=force-dynamic on all 10 Batch 16 routes", () => {
    const appDir = path.resolve(process.cwd(), "app");
    for (const meta of Object.values(BATCH16_FEATURE_META)) {
      for (const routePath of [meta.route, meta.aliasRoute]) {
        const filePath = path.join(appDir, routePath.slice(1), "route.ts");
        if (!fs.existsSync(filePath)) continue;
        const content = fs.readFileSync(filePath, "utf8");
        expect(content).toContain('export const runtime = "nodejs";');
        expect(content).toContain('export const dynamic = "force-dynamic";');
      }
    }
  });

  it("enforces 401, 403, 201, 200 replay, 409 conflict, SSE stream, and DELETE across R11-F76", async () => {
    const env = makeMockEnv();
    const handlers = createBatch16Handlers("R11-F76", env);

    const unauth = await handlers.GET(
      new Request("https://local/api/v2/r11/finops-velocity")
    );
    expect(unauth.status).toBe(401);

    const body = {
      idempotencyKey: "idem-f76-1",
      orgSlug: "acme-eng",
      periodLabel: "2026-W51",
      mergedPrCount: 120,
      revertedPrCount: 3,
      totalSpendUsd: 18,
      baselineProprietaryCostPerPrUsd: 2.5,
    };

    const created = await handlers.POST(
      new Request("https://local/api/v2/r11/finops-velocity", {
        method: "POST",
        headers: sessionHeaders("u-member"),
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
      new Request("https://local/api/v2/r11/finops-velocity", {
        method: "POST",
        headers: sessionHeaders("u-member"),
        body: JSON.stringify(body),
      })
    );
    expect(replay.status).toBe(200);

    const sse = await handlers.GET(
      new Request("https://local/api/v2/r11/finops-velocity?stream=1", {
        headers: sessionHeaders("u-member"),
      })
    );
    expect(sse.status).toBe(200);
    expect(sse.headers.get("Content-Type")).toContain("text/event-stream");

    const conflict = await handlers.PATCH(
      new Request("https://local/api/v2/r11/finops-velocity", {
        method: "PATCH",
        headers: sessionHeaders("u-member"),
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
        `https://local/api/v2/r11/finops-velocity?id=${createdJson.record.id}`,
        {
          method: "DELETE",
          headers: sessionHeaders("u-member"),
        }
      )
    );
    expect(forbidden.status).toBe(403);

    const deleted = await handlers.DELETE(
      new Request(
        `https://local/api/v2/r11/finops-velocity?id=${createdJson.record.id}`,
        {
          method: "DELETE",
          headers: sessionHeaders("u-admin"),
        }
      )
    );
    expect(deleted.status).toBe(200);
  });

  it("rejects non-Firecracker runtime on R11-F77, quarantined model on R11-F79, and >5 agents on R11-F80", async () => {
    const env = makeMockEnv();
    const h77 = createBatch16Handlers("R11-F77", env);
    const r77 = await h77.POST(
      new Request("https://local/api/v2/r11/swarm-marketplace", {
        method: "POST",
        headers: sessionHeaders("u-member"),
        body: JSON.stringify({
          packSlug: "unsafe-pack",
          domain: "iac",
          sdkVersion: "1.0.0",
          executionRuntime: "host_shell",
          bundleSha256: "b".repeat(64),
          catalogPackCount: 55,
        }),
      })
    );
    expect(r77.status).toBe(400);
    expect(((await r77.json()) as { error: { code: string } }).error.code).toBe(
      "UNSAFE_PLUGIN_RUNTIME"
    );

    const h79 = createBatch16Handlers("R11-F79", env);
    const r79 = await h79.POST(
      new Request("https://local/api/v2/r11/openweight-economics", {
        method: "POST",
        headers: sessionHeaders("u-member"),
        body: JSON.stringify({
          modelName: "Qwen3.8-Max",
          weightLicense: "Apache-2.0",
          gpuTier: "H100",
          cachedInputTokens: 100000,
          outputTokens: 10000,
          blendedCostPerPrUsd: 0.12,
        }),
      })
    );
    expect(r79.status).toBe(400);
    expect(((await r79.json()) as { error: { code: string } }).error.code).toBe(
      "QUARANTINED_MODEL_LICENSE"
    );

    const h80 = createBatch16Handlers("R11-F80", env);
    const r80 = await h80.POST(
      new Request("https://local/api/v2/r11/autonomous-nl-exec", {
        method: "POST",
        headers: sessionHeaders("u-member"),
        body: JSON.stringify({
          customerPersona: "incident_cmdr",
          naturalLanguagePrompt: "Run a live SEV-1 war room with 12 agents",
          mcpTools: ["spawn_crdt_room"],
          maxConcurrentAgents: 12,
          daemonSandbox: true,
          hitlApprovalRequired: true,
        }),
      })
    );
    expect(r80.status).toBe(400);
    expect(((await r80.json()) as { error: { code: string } }).error.code).toBe(
      "GUARDRAIL_VIOLATION"
    );
  });

  it("enforces 429 rate limits on GET when bucket is exhausted", async () => {
    const env = makeMockEnv();
    const tight = new Batch16ResilienceController({
      maxTokens: 1,
      refillPerSec: 0,
    });
    const handlers = createBatch16Handlers("R11-F78", {
      ...env,
      resilience: tight,
    });
    const first = await handlers.GET(
      new Request("https://local/api/v2/r11/oss-bounty-swarm", {
        headers: sessionHeaders("u-member"),
      })
    );
    expect(first.status).toBe(200);
    const second = await handlers.GET(
      new Request("https://local/api/v2/r11/oss-bounty-swarm", {
        headers: sessionHeaders("u-member"),
      })
    );
    expect(second.status).toBe(429);
  });
});
