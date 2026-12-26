import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor } from "../db";
import {
  attestInlineDiffHunk,
  attestYjsSpecCanvasOp,
  Batch10ResilienceController,
  decomposeTaskDag,
  evaluateHermeticBuildCache,
  provisionPreviewMesh,
  verifyPreviewGateSignature,
  verifyYjsOpSignature,
} from "./domain";
import { PgBatch10Repository, type Batch10FeatureKey } from "./repository";
import { createBatch10RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch10-test-signing-secret-32bytes-minimum-key";
const artifact = {
  toolchain: "pnpm" as const, toolchainVersion: "10.28.2", target: "linux-x64",
  inputDigest: "a".repeat(64), artifactBase64: "YWJj",
  expectedContentHash: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
};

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
      if (normalized.startsWith("INSERT INTO agentic_human_batch10_usage_ledger")) {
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
          id: `90000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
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

describe("Batch 10 Domain & Route Handlers (R11-F46..F50)", () => {
  it("verifies DAG decomposer, preview mesh, hermetic CAS, Yjs spec canvas, and inline diff hunks", () => {
    const dag = decomposeTaskDag({
      epicId: "epic-46",
      humanApproved: true,
      nodes: [
        { id: "n1", dependsOn: [], allowedPaths: ["a.ts"], estimatedMinutes: 10 },
        { id: "n2", dependsOn: [], allowedPaths: ["b.ts"], estimatedMinutes: 10 },
        { id: "n3", dependsOn: [], allowedPaths: ["c.ts"], estimatedMinutes: 10 },
        { id: "n4", dependsOn: [], allowedPaths: ["d.ts"], estimatedMinutes: 10 },
      ],
    });
    expect(dag.hasCycle).toBe(false);
    expect(dag.speedupFactor).toBe(4);
    expect(dag.slaMet).toBe(true);

    const mesh = provisionPreviewMesh(
      {
        prNumber: 470,
        sandboxId: "sb-47",
        exposedPort: 3000,
        bootLatencyMs: 1800,
        idleHibernateMinutes: 15,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(mesh.slaMet).toBe(true);
    expect(
      verifyPreviewGateSignature("tenant-alpha", mesh.previewUrl, mesh.authGateSignature, TEST_SECRET)
    ).toBe(true);

    const cas = evaluateHermeticBuildCache(artifact, "tenant-alpha");
    expect(cas.contentHashVerified).toBe(true);
    expect(cas.size).toBe(3);
    expect(evaluateHermeticBuildCache(artifact, "tenant-beta").casKey).not.toBe(cas.casKey);
    for (const toolchain of ["bazel", "cargo", "pnpm"] as const) {
      expect(evaluateHermeticBuildCache({ ...artifact, toolchain, toolchainVersion: "11" }, "tenant-alpha").casKey).not.toBe(cas.casKey);
    }
    for (const artifactBase64 of ["YWJk", "YWJj!", "", "YWI="]) {
      expect(evaluateHermeticBuildCache({ ...artifact, artifactBase64 }, "tenant-alpha").contentHashVerified).toBe(false);
    }

    const canvas = attestYjsSpecCanvasOp(
      {
        canvasId: "canvas-49",
        actorId: "actor-admin",
        opSeq: 5,
        nodeCount: 600,
        activeUsers: 20,
        syncLatencyMs: 21,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(canvas.virtualizationRequired).toBe(true);
    expect(canvas.slaMet).toBe(true);
    expect(
      verifyYjsOpSignature("tenant-alpha", "canvas-49", "actor-admin", 5, canvas.opSignature, TEST_SECRET)
    ).toBe(true);

    const hunk = attestInlineDiffHunk(
      {
        prId: "pr-50",
        filePath: "apps/web/lib/a.ts",
        hunkRange: "@@ -1,3 +1,5 @@",
        humanAuthorId: "dev-1",
        agentId: "agent-1",
        hasAstConflict: false,
        polishReductionPercent: 75,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(hunk.rebaseAction).toBe("clean_apply");
    expect(hunk.slaMet).toBe(true);
  });

  it("enforces fail-closed 401/403/400/409/429 and full authenticated CRUD + SSE across F46..F50", async () => {
    const db = createInMemoryPgStub();
    const repo = new PgBatch10Repository(db);
    const authLookup = createTestAuthLookup();

    const samples: Record<Batch10FeatureKey, Record<string, unknown>> = {
      f46: {
        epicId: "epic-100",
        nodes: [
          { id: "t1", dependsOn: [], allowedPaths: ["a.ts"], estimatedMinutes: 10 },
          { id: "t2", dependsOn: [], allowedPaths: ["b.ts"], estimatedMinutes: 10 },
        ],
      },
      f47: { prNumber: 47, sandboxId: "sb-1" },
      f48: artifact,
      f49: { canvasId: "c-1", actorId: "actor-admin", opSeq: 1 },
      f50: {
        prId: "pr-50",
        filePath: "src/index.ts",
        hunkRange: "@@ -1,2 +1,4 @@",
        humanAuthorId: "u1",
        agentId: "ag1",
      },
    };

    for (const key of ["f46", "f47", "f48", "f49", "f50"] as const) {
      const handlers = createBatch10RouteHandlers(key, {
        repo,
        authLookup,
        signingSecret: TEST_SECRET,
        resilience: new Batch10ResilienceController({ maxTokens: 20, refillPerSec: 10 }),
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

    const throttledHandlers = createBatch10RouteHandlers("f46", {
      repo,
      authLookup,
      signingSecret: TEST_SECRET,
      resilience: new Batch10ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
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
