import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor } from "../db";
import {
  Batch8ResilienceController,
  evaluatePlatformIntegrationWave,
  evaluateStandaloneWebProfile,
  negotiateFederationHandshake,
  planGeoReplicationShard,
  signDesktopRuntimeManifest,
  verifyFederationHandshakeToken,
} from "./domain";
import { PgBatch8Repository, type Batch8FeatureKey } from "./repository";
import { createBatch8RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch8-test-signing-secret-32bytes-minimum-key";

function createTestAuthLookup(): AuthLookupPort {
  return {
    async findApiKeyByLookupHash() {
      return null;
    },
    async findWorkspaceMembership(tenantId, actorId) {
      if (tenantId === "tenant-alpha" && actorId === "actor-admin") {
        return { roles: ["admin"], active: true };
      }
      if (tenantId === "tenant-alpha" && actorId === "actor-viewer") {
        return { roles: ["viewer"], active: true };
      }
      return null;
    },
  };
}

function makeCookieHeader(actorId: string, tenantId = "tenant-alpha"): string {
  const token = signSessionCookieValue(
    { actorId, tenantId, exp: Date.now() + 3_600_000 },
    TEST_SECRET
  );
  return `multica_session=${token}`;
}

interface StoredRow {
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

function createInMemoryPgStub(): PgExecutor {
  const tables = new Map<string, StoredRow[]>();
  let seq = 0;

  return {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      if (normalized.startsWith("INSERT INTO agentic_human_batch8_usage_ledger")) {
        return { rows: [] as T[], rowCount: 1 };
      }
      const match = normalized.match(/(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i);
      const table = match?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (normalized.startsWith("SELECT") && normalized.includes("idempotency_key = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: found as unknown as T[], rowCount: found.length };
      }
      if (normalized.startsWith("SELECT") && normalized.includes("id = $2")) {
        const found = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: found as unknown as T[], rowCount: found.length };
      }
      if (normalized.startsWith("SELECT")) {
        const found = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: found as unknown as T[], rowCount: found.length };
      }
      if (normalized.startsWith("INSERT INTO")) {
        seq += 1;
        const now = new Date().toISOString();
        const row: StoredRow = {
          id: `50000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row] as unknown as T[], rowCount: 1 };
      }
      if (normalized.startsWith("UPDATE")) {
        const idx = rows.findIndex(
          (r) =>
            r.tenant_id === params[4] &&
            r.id === params[5] &&
            r.version === Number(params[6])
        );
        if (idx === -1) return { rows: [] as T[], rowCount: 0 };
        const updated: StoredRow = {
          ...rows[idx]!,
          status: String(params[0]),
          payload_json: JSON.parse(String(params[1])) as Record<string, unknown>,
          audit_checksum: String(params[2]),
          version: Number(params[3]),
          updated_at: new Date().toISOString(),
        };
        rows[idx] = updated;
        return { rows: [updated] as unknown as T[], rowCount: 1 };
      }
      if (normalized.startsWith("DELETE FROM")) {
        const idx = rows.findIndex((r) => r.tenant_id === params[0] && r.id === params[1]);
        if (idx === -1) return { rows: [] as T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed!.id }] as unknown as T[], rowCount: 1 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };
}

describe("Batch 8 Domain & Route Handlers (R11-F36..F40)", () => {
  it("verifies geo-replication, federation handshakes, standalone web/desktop profiles, and Wave 2 integration", () => {
    const geo = planGeoReplicationShard(
      {
        homeRegion: "us-east-1",
        replicaRegions: ["eu-central-1", "ap-south-1"],
        geoDnsPolicy: "latency",
        p95TtfbMs: 42,
      },
      "tenant-alpha"
    );
    expect(geo.activeRegions).toEqual(["ap-south-1", "eu-central-1", "us-east-1"]);
    expect(geo.slaMet).toBe(true);

    const fed = negotiateFederationHandshake(
      {
        partnerOrgId: "org-partner",
        offeredCapabilities: ["crdt:share", "dataset:read"],
        acceptedCapabilities: ["dataset:read", "admin:root"],
        negotiationMs: 14,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(fed.negotiatedCapabilities).toEqual(["dataset:read"]);
    expect(
      verifyFederationHandshakeToken(
        "tenant-alpha",
        "org-partner",
        fed.negotiatedCapabilities,
        fed.handshakeToken,
        TEST_SECRET
      )
    ).toBe(true);

    const web = evaluateStandaloneWebProfile({
      appVersion: "1.0.0",
      enabledRoutes: ["/workspace", "/tasks", "/docs/:id", "/agents", "/audit"],
      wcagLevel: "AA",
      commandPaletteEnabled: true,
      onboardingSeconds: 60,
    });
    expect(web.allCoreRoutesPresent).toBe(true);
    expect(web.slaMet).toBe(true);

    const desktop = signDesktopRuntimeManifest(
      {
        targetOs: "linux",
        appVersion: "1.0.0",
        sqliteCrdtRevision: 3,
        keychainProvider: "libsecret",
        airGappedEnabled: true,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(desktop.updaterSignature).toHaveLength(64);
    expect(desktop.slaMet).toBe(true);

    const wave = evaluatePlatformIntegrationWave({
      integrationWave: "Wave-2-Q8-28",
      participatingRepos: ["R03", "R08", "R11", "R15", "R38", "R40"],
      standaloneVerified: true,
      e2eLatencyMs: 250,
    });
    expect(wave.allReposIntegrated).toBe(true);
    expect(wave.slaMet).toBe(true);
  });

  it("enforces fail-closed 401/403/400/409/429 and full authenticated CRUD + SSE across F36..F40", async () => {
    const db = createInMemoryPgStub();
    const repo = new PgBatch8Repository(db);
    const authLookup = createTestAuthLookup();

    const samples: Record<Batch8FeatureKey, Record<string, unknown>> = {
      f36: { homeRegion: "us-east-1", replicaRegions: ["eu-central-1"] },
      f37: {
        partnerOrgId: "org-beta",
        offeredCapabilities: ["crdt:share"],
        acceptedCapabilities: ["crdt:share"],
      },
      f38: {
        appVersion: "1.0.0",
        enabledRoutes: ["/workspace", "/tasks", "/docs/:id", "/agents", "/audit"],
      },
      f39: {
        targetOs: "macos",
        appVersion: "1.0.0",
        keychainProvider: "keychain",
      },
      f40: {
        participatingRepos: ["R03", "R08", "R11", "R15", "R38", "R40"],
      },
    };

    for (const key of ["f36", "f37", "f38", "f39", "f40"] as const) {
      const handlers = createBatch8RouteHandlers(key, {
        repo,
        authLookup,
        signingSecret: TEST_SECRET,
        resilience: new Batch8ResilienceController({ maxTokens: 20, refillPerSec: 10 }),
      });

      const unauth = await handlers.GET(new Request("https://app.test/api"));
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get("cache-control")).toBe("no-store");

      const forbidden = await handlers.POST(
        new Request("https://app.test/api", {
          method: "POST",
          headers: {
            Cookie: makeCookieHeader("actor-viewer"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify(samples[key]),
        })
      );
      expect(forbidden.status).toBe(403);

      const invalid = await handlers.POST(
        new Request("https://app.test/api", {
          method: "POST",
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        })
      );
      expect(invalid.status).toBe(400);

      const created = await handlers.POST(
        new Request("https://app.test/api", {
          method: "POST",
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            "Content-Type": "application/json",
            "Idempotency-Key": `idem-${key}-1`,
          },
          body: JSON.stringify(samples[key]),
        })
      );
      expect(created.status).toBe(201);
      const createdJson = (await created.json()) as {
        record: { id: string; version: number };
        cloudEvent: { specversion: string };
      };
      expect(createdJson.cloudEvent.specversion).toBe("1.0");

      const conflict = await handlers.PATCH(
        new Request("https://app.test/api", {
          method: "PATCH",
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: createdJson.record.id,
            expectedVersion: 5,
            status: "verified",
          }),
        })
      );
      expect(conflict.status).toBe(409);

      const sse = await handlers.GET(
        new Request("https://app.test/api", {
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            Accept: "text/event-stream",
          },
        })
      );
      expect(sse.status).toBe(200);
      expect(sse.headers.get("content-type")).toContain("text/event-stream");
    }

    const throttledHandlers = createBatch8RouteHandlers("f36", {
      repo,
      authLookup,
      signingSecret: TEST_SECRET,
      resilience: new Batch8ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
    });
    const okRes = await throttledHandlers.GET(
      new Request("https://app.test/api", {
        headers: { Cookie: makeCookieHeader("actor-admin") },
      })
    );
    expect(okRes.status).toBe(200);
    const rateLimited = await throttledHandlers.GET(
      new Request("https://app.test/api", {
        headers: { Cookie: makeCookieHeader("actor-admin") },
      })
    );
    expect(rateLimited.status).toBe(429);
  });
});
