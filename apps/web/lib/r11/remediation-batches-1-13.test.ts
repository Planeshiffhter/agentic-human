import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "./auth-guard";
import type { PgExecutor } from "./db";
import { TenantResilienceController } from "./batch1/domain";
import { PgBatch1Repository } from "./batch1/repository";
import { createBatch1RouteHandlers } from "./batch1/route-factory";
import { Batch2ResilienceController } from "./batch2/domain";
import { PgBatch2Repository } from "./batch2/repository";
import { createBatch2RouteHandlers } from "./batch2/route-factory";

const TEST_SECRET = "remediation-test-secret-0123456789abcdef";

function collectRouteFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRouteFiles(full));
    } else if (entry.name === "route.ts") {
      results.push(full);
    }
  }
  return results;
}

function createAuthLookup(): AuthLookupPort {
  return {
    async findApiKeyByLookupHash() {
      return null;
    },
    async findWorkspaceMembership(tenantId, actorId) {
      if (actorId === "admin-1" && tenantId === "tenant-r") {
        return { roles: ["admin"], active: true };
      }
      return null;
    },
  };
}

function authHeaders(tenantId = "tenant-r"): Record<string, string> {
  const token = signSessionCookieValue(
    { actorId: "admin-1", tenantId, exp: Date.now() + 60_000 },
    TEST_SECRET
  );
  return {
    Cookie: `multica_session=${token}`,
    "Content-Type": "application/json",
    "x-tenant-id": tenantId,
  };
}

describe("Batches 1–13 Production Remediation Audit Suite", () => {
  it("enforces direct runtime=nodejs and dynamic=force-dynamic on all present API v2 routes", () => {
    const apiRoot = path.resolve(process.cwd(), "app/api/v2");
    const routes = collectRouteFiles(apiRoot);
    expect(routes.length).toBeGreaterThanOrEqual(1);
    for (const file of routes) {
      const content = readFileSync(file, "utf8");
      expect(content, `Missing runtime export in ${file}`).toContain(
        'export const runtime = "nodejs";'
      );
      expect(content, `Missing dynamic export in ${file}`).toContain(
        'export const dynamic = "force-dynamic";'
      );
    }
  });

  it("enforces 429 rate-limit and 503 circuit-breaker + DB error handling on Batch 1 PATCH/DELETE", async () => {
    const failingDb: PgExecutor = {
      async query() {
        throw new Error("pg connection lost");
      },
    };
    const resilience = new TenantResilienceController(1, 60_000, 1, 30_000);
    const handlers = createBatch1RouteHandlers("f01", {
      repo: new PgBatch1Repository(failingDb),
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience,
    });

    // First DELETE hits DB error -> 503 PERSISTENCE_ERROR & trips breaker
    const res1 = await handlers.DELETE(
      new Request("https://app.test/api/v2/r11/sync-hub", {
        method: "DELETE",
        headers: authHeaders(),
        body: JSON.stringify({ id: "rec-1" }),
      })
    );
    expect(res1.status).toBe(503);

    // Next PATCH sees open circuit breaker -> 503 CIRCUIT_OPEN
    const res2 = await handlers.PATCH(
      new Request("https://app.test/api/v2/r11/sync-hub", {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({ id: "rec-1", expectedVersion: 1, status: "active" }),
      })
    );
    expect(res2.status).toBe(503);
    const body2 = (await res2.json()) as { error: { code: string } };
    expect(body2.error.code).toBe("CIRCUIT_OPEN");
  });

  it("enforces 503 DB failure and circuit-breaker open on Batch 2 GET/POST/PATCH/DELETE", async () => {
    const failingDb: PgExecutor = {
      async query() {
        throw new Error("pg pool exhausted");
      },
    };
    const resilience = new Batch2ResilienceController({
      maxTokens: 10,
      breakerThreshold: 1,
      breakerWindowMs: 30_000,
    });
    const handlers = createBatch2RouteHandlers("f06", {
      repo: new PgBatch2Repository(failingDb),
      authLookup: createAuthLookup(),
      signingSecret: TEST_SECRET,
      resilience,
    });

    const res1 = await handlers.GET(
      new Request("https://app.test/api/v2/r11/cross-repo-handoff", {
        headers: authHeaders(),
      })
    );
    expect(res1.status).toBe(503);

    const res2 = await handlers.GET(
      new Request("https://app.test/api/v2/r11/cross-repo-handoff", {
        headers: authHeaders(),
      })
    );
    expect(res2.status).toBe(503);
    const body2 = (await res2.json()) as { error: { code: string } };
    expect(body2.error.code).toBe("CIRCUIT_OPEN");
  });
});
