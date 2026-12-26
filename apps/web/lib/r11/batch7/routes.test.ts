import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor } from "../db";
import {
  Batch7ResilienceController,
  compileI18nRegionalPack,
  evaluateAutonomousAgentRun,
  evaluateSandboxedPluginManifest,
  reconcilePwaSyncCursor,
  signSovereignBundleManifest,
  verifySovereignManifestSignature,
} from "./domain";
import { PgBatch7Repository, type Batch7FeatureKey } from "./repository";
import { createBatch7RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch7-test-signing-secret-32bytes-minimum-key";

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
      if (normalized.startsWith("INSERT INTO agentic_human_batch7_usage_ledger")) {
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
          id: `30000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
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

describe("Batch 7 Domain & Route Handlers (R11-F31..F35)", () => {
  it("evaluates sovereign manifests, plugin sandboxes, RTL i18n packs, PWA sync cursors, and bounded agent runs", () => {
    const sovereign = signSovereignBundleManifest(
      {
        releaseTag: "v1.4.0",
        helmChartVersion: "1.4.0",
        airGappedRegistry: "registry.internal/kestrel",
        imageDigests: ["sha256:1234567890abcdef"],
        coldBootSeconds: 45,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(sovereign.slaMet).toBe(true);
    expect(
      verifySovereignManifestSignature(
        sovereign.bundleDigest,
        sovereign.manifestSignature,
        TEST_SECRET
      )
    ).toBe(true);

    const plugin = evaluateSandboxedPluginManifest(
      {
        pluginId: "triage-bot",
        hookEvent: "issue.created",
        requestedCapabilities: ["read:issues", "shell:exec"],
        coldStartMs: 11,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(plugin.sandboxApproved).toBe(false);
    expect(plugin.deniedCapabilities).toEqual(["shell:exec"]);
    expect(plugin.slaMet).toBe(true);

    const i18n = compileI18nRegionalPack({
      locale: "ar-SA",
      regionCompliance: "GDPR",
      messages: { hello: "مرحبا" },
      gzippedBytes: 4096,
    });
    expect(i18n.direction).toBe("rtl");
    expect(i18n.slaMet).toBe(true);

    const pwa = reconcilePwaSyncCursor(
      {
        deviceId: "dev-1",
        lastSyncCursor: "c-10",
        queuedMutations: 0,
        pushEndpoint: "https://push.example.com/sub/1",
        lighthousePwaScore: 98,
      },
      "tenant-alpha"
    );
    expect(pwa.offlineQueueDrained).toBe(true);
    expect(pwa.pushSubscriptionHash).toHaveLength(64);
    expect(pwa.slaMet).toBe(true);

    const agent = evaluateAutonomousAgentRun({
      objective: "Auto-remediate failing lint rule",
      maxSteps: 5,
      tokenBudget: 10000,
      executedSteps: ["plan", "patch", "verify"],
      spinUpMs: 600,
    });
    expect(agent.boundedWithinSteps).toBe(true);
    expect(agent.withinTokenBudget).toBe(true);
    expect(agent.slaMet).toBe(true);
  });

  it("enforces fail-closed 401/403/400/409/429 and full authenticated CRUD + SSE across F31..F35", async () => {
    const db = createInMemoryPgStub();
    const repo = new PgBatch7Repository(db);
    const authLookup = createTestAuthLookup();

    const samples: Record<Batch7FeatureKey, Record<string, unknown>> = {
      f31: {
        releaseTag: "v1.4.0",
        helmChartVersion: "1.4.0",
        airGappedRegistry: "registry.internal/kestrel",
        imageDigests: ["sha256:1234567890abcdef"],
      },
      f32: {
        pluginId: "triage-bot",
        hookEvent: "issue.created",
        requestedCapabilities: ["read:issues"],
      },
      f33: {
        locale: "he-IL",
        messages: { title: "שלום" },
      },
      f34: {
        deviceId: "pwa-1",
        lastSyncCursor: "cur-1",
      },
      f35: {
        objective: "Verify bounded autonomous workflow",
        executedSteps: ["plan", "execute"],
      },
    };

    for (const key of ["f31", "f32", "f33", "f34", "f35"] as const) {
      const handlers = createBatch7RouteHandlers(key, {
        repo,
        authLookup,
        signingSecret: TEST_SECRET,
        resilience: new Batch7ResilienceController({ maxTokens: 20, refillPerSec: 10 }),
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

    const throttledHandlers = createBatch7RouteHandlers("f31", {
      repo,
      authLookup,
      signingSecret: TEST_SECRET,
      resilience: new Batch7ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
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
