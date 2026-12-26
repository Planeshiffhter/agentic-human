import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { decryptAes256Gcm } from "../crypto";
import type { PgExecutor } from "../db";
import { Batch14ResilienceController } from "./domain";
import { PgBatch14Repository } from "./repository";
import { createBatch14RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch14-test-signing-secret-0123456789abcdef";

function createInMemoryExecutor(): PgExecutor {
  const tables = new Map<string, Map<string, Record<string, unknown>>>();
  let seq = 1;

  const getTable = (name: string) => {
    let map = tables.get(name);
    if (!map) {
      map = new Map();
      tables.set(name, map);
    }
    return map;
  };

  return {
    async query<T = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      const tableMatch = normalized.match(/(?:INTO|FROM|UPDATE)\s+([a-z0-9_]+)/i);
      const table = getTable(tableMatch?.[1] ?? "unknown");

      if (normalized.startsWith("INSERT INTO agentic_human_batch14_usage_ledger")) {
        return { rows: [] as T[], rowCount: 1 };
      }
      if (normalized.startsWith("INSERT INTO")) {
        const [tenantId, idempotencyKey, status, payloadStr, auditChecksum] = params;
        for (const existing of table.values()) {
          if (
            existing.tenant_id === tenantId &&
            existing.idempotency_key === idempotencyKey
          ) {
            return { rows: [] as T[], rowCount: 0 };
          }
        }
        const id = `row-${seq++}`;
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
        table.set(id, row);
        return { rows: [row as T], rowCount: 1 };
      }
      if (normalized.includes("WHERE tenant_id = $1 AND idempotency_key = $2")) {
        const [tenantId, idempotencyKey] = params;
        const found = [...table.values()].find(
          (r) => r.tenant_id === tenantId && r.idempotency_key === idempotencyKey
        );
        return { rows: found ? [found as T] : [], rowCount: found ? 1 : 0 };
      }
      if (normalized.includes("SELECT version FROM")) {
        const [tenantId, id] = params;
        const row = table.get(String(id));
        if (!row || row.tenant_id !== tenantId) return { rows: [], rowCount: 0 };
        return { rows: [{ version: row.version } as T], rowCount: 1 };
      }
      if (normalized.includes("WHERE tenant_id = $1 AND id = $2") && normalized.startsWith("SELECT")) {
        const [tenantId, id] = params;
        const row = table.get(String(id));
        if (!row || row.tenant_id !== tenantId) return { rows: [], rowCount: 0 };
        return { rows: [row as T], rowCount: 1 };
      }
      if (normalized.startsWith("SELECT") && normalized.includes("WHERE tenant_id = $1")) {
        const [tenantId, limit] = params;
        const rows = [...table.values()]
          .filter((r) => r.tenant_id === tenantId)
          .slice(0, Number(limit ?? 50));
        return { rows: rows as T[], rowCount: rows.length };
      }
      if (normalized.startsWith("UPDATE")) {
        const [status, payloadStr, auditChecksum, tenantId, id, expectedVersion] = params;
        const row = table.get(String(id));
        if (!row || row.tenant_id !== tenantId || Number(row.version) !== Number(expectedVersion)) {
          return { rows: [], rowCount: 0 };
        }
        const updated = {
          ...row,
          status: status ?? row.status,
          payload_json: payloadStr ? JSON.parse(String(payloadStr)) : row.payload_json,
          audit_checksum: auditChecksum,
          version: Number(row.version) + 1,
          updated_at: new Date().toISOString(),
        };
        table.set(String(id), updated);
        return { rows: [updated as T], rowCount: 1 };
      }
      if (normalized.startsWith("DELETE")) {
        const [tenantId, id] = params;
        const row = table.get(String(id));
        if (!row || row.tenant_id !== tenantId) return { rows: [], rowCount: 0 };
        table.delete(String(id));
        return { rows: [{ id: row.id } as T], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

function createAuthLookup(): AuthLookupPort {
  return {
    async findApiKeyByLookupHash() {
      return null;
    },
    async findWorkspaceMembership(tenantId, actorId) {
      if (actorId === "admin-1" && tenantId === "tenant-a") {
        return { roles: ["admin"], active: true };
      }
      if (actorId === "viewer-1" && tenantId === "tenant-a") {
        return { roles: ["viewer"], active: true };
      }
      return null;
    },
  };
}

function authHeaders(actorId: string, tenantId = "tenant-a"): Record<string, string> {
  const token = signSessionCookieValue(
    { actorId, tenantId, exp: Date.now() + 60_000 },
    TEST_SECRET
  );
  return {
    Cookie: `multica_session=${token}`,
    "Content-Type": "application/json",
    "x-tenant-id": tenantId,
  };
}

describe("Batch 14 Route Handlers (R11-F66..R11-F70)", () => {
  it("enforces fail-closed 401/403, bounded 60s solver budget on R11-F66, and leakage guard on R11-F67", async () => {
    const repo = new PgBatch14Repository(createInMemoryExecutor());
    const deps = {
      repo,
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience: new Batch14ResilienceController(),
    };

    const f66 = createBatch14RouteHandlers("R11-F66", deps);
    expect((await f66.GET(new Request("https://app.test/api/v2/r11/formal-verification"))).status).toBe(401);
    expect(
      (
        await f66.POST(
          new Request("https://app.test/api/v2/r11/formal-verification", {
            method: "POST",
            headers: authHeaders("viewer-1"),
            body: JSON.stringify({}),
          })
        )
      ).status
    ).toBe(403);

    const createdF66 = await f66.POST(
      new Request("https://app.test/api/v2/r11/formal-verification", {
        method: "POST",
        headers: { ...authHeaders("admin-1"), "Idempotency-Key": "f66-k1" },
        body: JSON.stringify({
          schemaVersion: 1, repoSlug: "org/ledger", prNumber: 77, revision: "a".repeat(40),
          variables: [{ name: "x", min: -5, max: 5 }],
          invariants: [{ name: "square", left: ["x", "x", "*"], relation: ">=", right: [0] }],
        }),
      })
    );
    expect(createdF66.status).toBe(201);
    const f66Json = (await createdF66.json()) as {
      record: { payloadJson: { slaCompliant: boolean; solverTimedOut: boolean } };
    };
    expect(f66Json.record.payloadJson.slaCompliant).toBe(true);
    expect(f66Json.record.payloadJson.solverTimedOut).toBe(false);

    const f67 = createBatch14RouteHandlers("R11-F67", deps);
    const leaked = await f67.POST(
      new Request("https://app.test/api/v2/r11/swebench-eval", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/core",
          modelId: "qwen3-coder-30b",
          modelCutoffDate: "2026-06-01",
          evalCommitDate: "2026-05-15",
          tasksTotal: 50,
          tasksResolved: 40,
        }),
      })
    );
    expect(leaked.status).toBe(400);

    const validF67 = await f67.POST(
      new Request("https://app.test/api/v2/r11/swebench-eval", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/core",
          modelId: "qwen3-coder-30b",
          modelCutoffDate: "2026-06-01",
          evalCommitDate: "2026-10-01",
          tasksTotal: 50,
          tasksResolved: 42,
        }),
      })
    );
    expect(validF67.status).toBe(201);
  });

  it("encrypts R11-F68 scoped token with AES-256-GCM, signs R11-F69 SLSA L3 trailer, and streams SSE", async () => {
    const repo = new PgBatch14Repository(createInMemoryExecutor());
    const deps = {
      repo,
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience: new Batch14ResilienceController(),
    };

    const f68 = createBatch14RouteHandlers("R11-F68", deps);
    const f68Res = await f68.POST(
      new Request("https://app.test/api/v2/r11/git-fabric", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          provider: "gitlab",
          repoSlug: "group/service",
          r22ScopedToken: "glpat-super-secret-token-123",
          supportedCapabilities: [
            "clone",
            "branch",
            "pull_request",
            "review_comment",
            "webhook",
            "status_check",
          ],
          contractTestsPassed: true,
        }),
      })
    );
    expect(f68Res.status).toBe(201);
    const f68Json = (await f68Res.json()) as {
      record: { payloadJson: { encryptedScopedToken: string; parityScorePct: number } };
    };
    expect(f68Json.record.payloadJson.parityScorePct).toBe(100);
    expect(
      decryptAes256Gcm(f68Json.record.payloadJson.encryptedScopedToken, TEST_SECRET)
    ).toBe("glpat-super-secret-token-123");

    const f69 = createBatch14RouteHandlers("R11-F69", deps);
    const f69Res = await f69.POST(
      new Request("https://app.test/api/v2/r11/ai-provenance", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/core",
          prNumber: 12,
          commitSha: "0123456789abcdef",
          modelId: "qwen3-coder-30b",
          aiLinesAdded: 180,
          humanLinesAdded: 20,
          slsaLevel: "L3",
          sbomDependenciesCount: 42,
        }),
      })
    );
    expect(f69Res.status).toBe(201);
    const f69Json = (await f69Res.json()) as {
      record: { payloadJson: { commitTrailer: string; aiSharePct: number } };
    };
    expect(f69Json.record.payloadJson.aiSharePct).toBe(90);
    expect(f69Json.record.payloadJson.commitTrailer).toContain("AI-Provenance-Receipt: L3:");

    const sseRes = await f69.GET(
      new Request("https://app.test/api/v2/r11/ai-provenance?stream=sse", {
        headers: authHeaders("admin-1"),
      })
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("Content-Type")).toContain("text/event-stream");
    expect(await sseRes.text()).toContain("event: r11.batch14");
  });

  it("blocks symlink traversal & protected paths on R11-F70 and enforces 409/429/503", async () => {
    const repo = new PgBatch14Repository(createInMemoryExecutor());
    const resilience = new Batch14ResilienceController({ maxTokens: 3 });
    const f70 = createBatch14RouteHandlers("R11-F70", {
      repo,
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience,
    });

    const traversal = await f70.POST(
      new Request("https://app.test/api/v2/r11/rebac-path-policy", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          idempotencyKey: "f70-trav-1",
          repoSlug: "org/infra",
          branch: "main",
          requestedPath: "src/../../auth/secrets.ts",
          toolName: "write_file",
          deniedPathPrefixes: ["auth/", "prod.tf"],
          policyEvalLatencyMs: 1.4,
        }),
      })
    );
    expect(traversal.status).toBe(201);
    const travJson = (await traversal.json()) as {
      record: { id: string; payloadJson: { decision: string; symlinkTraversalDetected: boolean } };
    };
    expect(travJson.record.payloadJson.decision).toBe("deny");
    expect(travJson.record.payloadJson.symlinkTraversalDetected).toBe(true);

    const conflict = await f70.PATCH(
      new Request("https://app.test/api/v2/r11/rebac-path-policy", {
        method: "PATCH",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({ id: travJson.record.id, expectedVersion: 99, status: "archived" }),
      })
    );
    expect(conflict.status).toBe(409);

    const deleted = await f70.DELETE(
      new Request(`https://app.test/api/v2/r11/rebac-path-policy?id=${travJson.record.id}`, {
        method: "DELETE",
        headers: authHeaders("admin-1"),
      })
    );
    expect(deleted.status).toBe(200);

    const rateLimited = await f70.GET(
      new Request("https://app.test/api/v2/r11/rebac-path-policy", {
        headers: authHeaders("admin-1"),
      })
    );
    expect(rateLimited.status).toBe(429);

    resilience.recordFailure("tenant-a:R11-F70");
    resilience.recordFailure("tenant-a:R11-F70");
    resilience.recordFailure("tenant-a:R11-F70");
    const circuitOpen = await f70.GET(
      new Request("https://app.test/api/v2/r11/rebac-path-policy", {
        headers: authHeaders("admin-1"),
      })
    );
    expect(circuitOpen.status).toBe(503);
  });
});
