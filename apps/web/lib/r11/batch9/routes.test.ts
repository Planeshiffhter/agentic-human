import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor } from "../db";
import {
  adjudicateSpeculativePatchRace,
  allocateCowGitWorktree,
  Batch9ResilienceController,
  evaluateTokenBudgetBreaker,
  planFirecrackerSnapshotPool,
  routeSwarmModelCascade,
  verifyRaceWinnerSignature,
} from "./domain";
import { PgBatch9Repository, type Batch9FeatureKey } from "./repository";
import { createBatch9RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch9-test-signing-secret-32bytes-minimum-key";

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
      if (normalized.startsWith("INSERT INTO agentic_human_batch9_usage_ledger")) {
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
          id: `70000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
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

describe("Batch 9 Domain & Route Handlers (R11-F41..F45)", () => {
  it("verifies model cascade, patch racing, token budget breaker, Firecracker pool, and CoW worktrees", () => {
    const cascade = routeSwarmModelCascade({
      taskKind: "unit_test",
      complexityScore: 0.25,
      priorTestFailed: true,
      baselineCostUsd: 1.0,
      cascadeCostUsd: 0.35,
    });
    expect(cascade.selectedTier).toBe("mid");
    expect(cascade.escalated).toBe(true);
    expect(cascade.costCutPercent).toBe(65);
    expect(cascade.slaMet).toBe(true);

    const race = adjudicateSpeculativePatchRace(
      {
        issuePriority: "P0",
        candidates: [
          {
            modelId: "model-a",
            testsPassed: true,
            diffLines: 48,
            durationMs: 1200,
            patchDigest: "sha256-aaaa1111",
          },
          {
            modelId: "model-b",
            testsPassed: true,
            diffLines: 19,
            durationMs: 1400,
            patchDigest: "sha256-bbbb2222",
          },
          {
            modelId: "model-c",
            testsPassed: false,
            diffLines: 10,
            durationMs: 900,
            patchDigest: "sha256-cccc3333",
          },
        ],
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(race.winnerModelId).toBe("model-b");
    expect(race.slaMet).toBe(true);
    expect(
      verifyRaceWinnerSignature(
        "tenant-alpha",
        "model-b",
        "sha256-bbbb2222",
        race.winnerSignature ?? "",
        TEST_SECRET
      )
    ).toBe(true);

    const breaker = evaluateTokenBudgetBreaker(
      {
        runId: "run-42",
        spendUsd: 10.5,
        hardCapUsd: 10,
        consecutiveIdenticalCalls: 4,
        checkpointCursor: "ckpt-12",
      },
      "tenant-alpha"
    );
    expect(breaker.fsmState).toBe("tripped_killed");
    expect(breaker.loopDetected).toBe(true);
    expect(breaker.slaMet).toBe(true);

    const pool = planFirecrackerSnapshotPool({
      poolName: "pool-prod-1",
      baseImageTag: "fc-node22-v4",
      warmSnapshots: 12,
      targetWarmSnapshots: 10,
      restoreLatencyMs: 210,
      snapshotAgeHours: 4,
    });
    expect(pool.rebuildRecommended).toBe(false);
    expect(pool.slaMet).toBe(true);

    const wt = allocateCowGitWorktree(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        agentId: "agent-01",
        branchName: "prod/batch-9",
        jailRootPath: "/var/lib/kestrel/worktrees/agent-01",
        cowFilesystem: "btrfs",
        spawnLatencyMs: 80,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(wt.jailSafe).toBe(true);
    expect(wt.worktreeLeaseToken).toHaveLength(32);
    expect(wt.slaMet).toBe(true);
  });

  it("enforces fail-closed 401/403/400/409/429 and full authenticated CRUD + SSE across F41..F45", async () => {
    const db = createInMemoryPgStub();
    const repo = new PgBatch9Repository(db);
    const authLookup = createTestAuthLookup();

    const samples: Record<Batch9FeatureKey, Record<string, unknown>> = {
      f41: {
        taskKind: "lint",
        complexityScore: 0.2,
        baselineCostUsd: 1.0,
        cascadeCostUsd: 0.3,
      },
      f42: {
        issuePriority: "P0",
        candidates: [
          {
            modelId: "model-fast",
            testsPassed: true,
            diffLines: 14,
            durationMs: 850,
            patchDigest: "sha256-fast9999",
          },
        ],
      },
      f43: {
        runId: "run-budget-1",
        spendUsd: 4.5,
        hardCapUsd: 10,
      },
      f44: {
        poolName: "pool-kvm-west",
        baseImageTag: "fc-base-v2",
        warmSnapshots: 8,
        targetWarmSnapshots: 8,
        restoreLatencyMs: 195,
      },
      f45: {
        repoSlug: "Planeshiffhter/agentic-human",
        agentId: "agent-09",
        branchName: "feat/cow-mux",
        jailRootPath: "/srv/jails/agent-09",
        cowFilesystem: "btrfs",
        spawnLatencyMs: 72,
      },
    };

    for (const key of ["f41", "f42", "f43", "f44", "f45"] as const) {
      const handlers = createBatch9RouteHandlers(key, {
        repo,
        authLookup,
        signingSecret: TEST_SECRET,
        resilience: new Batch9ResilienceController({ maxTokens: 20, refillPerSec: 10 }),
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

    const throttledHandlers = createBatch9RouteHandlers("f41", {
      repo,
      authLookup,
      signingSecret: TEST_SECRET,
      resilience: new Batch9ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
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
