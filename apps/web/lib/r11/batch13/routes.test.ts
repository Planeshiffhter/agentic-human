import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { decryptAes256Gcm } from "../crypto";
import type { PgExecutor } from "../db";
import { Batch13ResilienceController } from "./domain";
import { PgBatch13Repository } from "./repository";
import { createBatch13RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch13-test-signing-secret-0123456789abcdef";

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
      const tableName = tableMatch?.[1] ?? "unknown";
      const table = getTable(tableName);

      if (normalized.startsWith("INSERT INTO agentic_human_batch13_usage_ledger")) {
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
        if (
          !row ||
          row.tenant_id !== tenantId ||
          Number(row.version) !== Number(expectedVersion)
        ) {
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

describe("Batch 13 Route Handlers (R11-F61..R11-F65)", () => {
  it("enforces fail-closed 401/403, R22 reviewer check, loop guard, and optimistic lock 409 on R11-F61", async () => {
    const repo = new PgBatch13Repository(createInMemoryExecutor());
    const handlers = createBatch13RouteHandlers("R11-F61", {
      repo,
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience: new Batch13ResilienceController(),
    });

    const unauth = await handlers.GET(
      new Request("https://app.test/api/v2/r11/pr-remediation")
    );
    expect(unauth.status).toBe(401);

    const forbidden = await handlers.POST(
      new Request("https://app.test/api/v2/r11/pr-remediation", {
        method: "POST",
        headers: authHeaders("viewer-1"),
        body: JSON.stringify({}),
      })
    );
    expect(forbidden.status).toBe(403);

    const unverified = await handlers.POST(
      new Request("https://app.test/api/v2/r11/pr-remediation", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/core",
          prNumber: 12,
          reviewerId: "rev-1",
          reviewerR22Verified: false,
          roundNumber: 1,
          commentToPushSec: 45,
          addressedCommentIds: ["c-1"],
        }),
      })
    );
    expect(unverified.status).toBe(400);

    const loopExceeded = await handlers.POST(
      new Request("https://app.test/api/v2/r11/pr-remediation", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/core",
          prNumber: 12,
          reviewerId: "rev-1",
          reviewerR22Verified: true,
          roundNumber: 4,
          commentToPushSec: 45,
          addressedCommentIds: ["c-1"],
        }),
      })
    );
    expect(loopExceeded.status).toBe(400);

    const created = await handlers.POST(
      new Request("https://app.test/api/v2/r11/pr-remediation", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          idempotencyKey: "f61-k1",
          repoSlug: "org/core",
          prNumber: 12,
          reviewerId: "rev-1",
          reviewerR22Verified: true,
          roundNumber: 1,
          commentToPushSec: 45,
          addressedCommentIds: ["c-1", "c-2"],
        }),
      })
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as { record: { id: string; version: number } };

    const conflict = await handlers.PATCH(
      new Request("https://app.test/api/v2/r11/pr-remediation", {
        method: "PATCH",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          id: body.record.id,
          expectedVersion: 9,
          status: "completed",
        }),
      })
    );
    expect(conflict.status).toBe(409);
  });

  it("supports R11-F62 codebase map, R11-F63 adversarial critic, R11-F64 mutation gate, and SSE streaming", async () => {
    const repo = new PgBatch13Repository(createInMemoryExecutor());
    const deps = {
      repo,
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience: new Batch13ResilienceController(),
    };

    const f62 = createBatch13RouteHandlers("R11-F62", deps);
    const f62Res = await f62.POST(
      new Request("https://app.test/api/v2/r11/codebase-map", {
        method: "POST",
        headers: { ...authHeaders("admin-1"), "idempotency-key": "map-1" },
        body: JSON.stringify({
          repoSlug: "org/legacy-monolith", schemaVersion: 1, expectedVersion: 0,
          commitSha: "a".repeat(40), indexerEngine: "scip",
          symbols: [
            { id: "BillingService.charge", name: "charge", path: "billing.ts", line: 3 },
            { id: "Ledger.append", name: "append", path: "ledger.ts", line: 2 },
          ],
          symbolEdges: [
            { fromSymbol: "BillingService.charge", toSymbol: "Ledger.append", relation: "calls" },
          ],
        }),
      })
    );
    expect(f62Res.status).toBe(201);

    const sseRes = await f62.GET(
      new Request("https://app.test/api/v2/r11/codebase-map?stream=sse", {
        headers: authHeaders("admin-1"),
      })
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("Content-Type")).toContain("text/event-stream");
    expect(await sseRes.text()).toContain("event: r11.batch13");

    const f63 = createBatch13RouteHandlers("R11-F63", deps);
    const f63Res = await f63.POST(
      new Request("https://app.test/api/v2/r11/adversarial-critic", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/payments",
          prNumber: 99,
          seededVulnCount: 2,
          findings: [
            {
              cweId: "CWE-89",
              owaspCategory: "A03:2021-Injection",
              severity: "critical",
              pocVerified: true,
              filePath: "src/db.ts",
            },
            {
              cweId: "CWE-79",
              owaspCategory: "A03:2021-Injection",
              severity: "high",
              pocVerified: true,
              filePath: "src/view.tsx",
            },
            {
              cweId: "CWE-200",
              owaspCategory: "A01:2021-Broken-Access-Control",
              severity: "low",
              pocVerified: false,
              filePath: "src/debug.ts",
            },
          ],
        }),
      })
    );
    expect(f63Res.status).toBe(201);
    const f63Json = (await f63Res.json()) as {
      record: { payloadJson: { vulnCatchRatePct: number; dismissedFalseAlarmsCount: number; mergeBlocked: boolean } };
    };
    expect(f63Json.record.payloadJson.vulnCatchRatePct).toBe(100);
    expect(f63Json.record.payloadJson.dismissedFalseAlarmsCount).toBe(1);
    expect(f63Json.record.payloadJson.mergeBlocked).toBe(true);

    const f64 = createBatch13RouteHandlers("R11-F64", deps);
    const f64Res = await f64.POST(
      new Request("https://app.test/api/v2/r11/mutation-gate", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/core",
          runner: "stryker",
          diffScopedOnly: true,
          totalMutants: 100,
          killedMutants: 88,
          synthesizedEdgeTests: 6,
        }),
      })
    );
    expect(f64Res.status).toBe(201);
    const f64Json = (await f64Res.json()) as {
      record: { payloadJson: { mutationScorePct: number; slaCompliant: boolean } };
    };
    expect(f64Json.record.payloadJson.mutationScorePct).toBe(88);
    expect(f64Json.record.payloadJson.slaCompliant).toBe(true);
  });

  it("enforces VCR mock requirement, AES-256-GCM cassette encryption, and 429/503 resilience on R11-F65", async () => {
    const repo = new PgBatch13Repository(createInMemoryExecutor());
    const resilience = new Batch13ResilienceController({ maxTokens: 3 });
    const handlers = createBatch13RouteHandlers("R11-F65", {
      repo,
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience,
    });

    const traceHash = "a".repeat(64);
    const noVcr = await handlers.POST(
      new Request("https://app.test/api/v2/r11/deterministic-replay", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/ci",
          snapshotId: "snap-1",
          vcrMockRecorded: false,
          vcrCassettePayload: "{\"requests\":[]}",
          commitHistory: ["c0001", "c0002", "c0003"],
          firstFailingIndex: 1,
          rerunTraceHashes: [traceHash, traceHash],
        }),
      })
    );
    expect(noVcr.status).toBe(400);

    const created = await handlers.POST(
      new Request("https://app.test/api/v2/r11/deterministic-replay", {
        method: "POST",
        headers: authHeaders("admin-1"),
        body: JSON.stringify({
          repoSlug: "org/ci",
          snapshotId: "snap-2",
          vcrMockRecorded: true,
          vcrCassettePayload: "{\"http\":\"mocked-200\"}",
          commitHistory: ["c0001", "c0002", "c0003"],
          firstFailingIndex: 2,
          rerunTraceHashes: [traceHash, traceHash, traceHash],
        }),
      })
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      record: { id: string; payloadJson: { encryptedVcrCassette: string; bisectedCulpritCommit: string } };
    };
    expect(body.record.payloadJson.bisectedCulpritCommit).toBe("c0003");
    expect(
      decryptAes256Gcm(body.record.payloadJson.encryptedVcrCassette, TEST_SECRET)
    ).toBe("{\"http\":\"mocked-200\"}");

    // Exhaust remaining token on DELETE, then verify 429
    const delRes = await handlers.DELETE(
      new Request(
        `https://app.test/api/v2/r11/deterministic-replay?id=${body.record.id}`,
        { method: "DELETE", headers: authHeaders("admin-1") }
      )
    );
    expect(delRes.status).toBe(200);

    const rateLimited = await handlers.GET(
      new Request("https://app.test/api/v2/r11/deterministic-replay", {
        headers: authHeaders("admin-1"),
      })
    );
    expect(rateLimited.status).toBe(429);

    // Trip circuit breaker and verify 503
    const key = "tenant-a:R11-F65";
    resilience.recordFailure(key);
    resilience.recordFailure(key);
    resilience.recordFailure(key);
    const circuitOpen = await handlers.GET(
      new Request("https://app.test/api/v2/r11/deterministic-replay", {
        headers: authHeaders("admin-1"),
      })
    );
    expect(circuitOpen.status).toBe(503);
  });
});
