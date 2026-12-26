import { describe, expect, it } from "vitest";
import { decryptAes256Gcm } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import {
  Batch15ResilienceController,
  buildBatch15CloudEvent,
  evaluateChatSwarmBridge,
  evaluateDepMigrationSwarm,
  evaluateOncallTriage,
  evaluatePlaneEpicSync,
  evaluateVisualE2e,
  formatBatch15SseStream,
} from "./domain";
import { PgBatch15Repository } from "./repository";

const SECRET = "test-signing-secret-batch15-32-chars-minimum!";

describe("Batch 15 domain engines & crypto invariants", () => {
  it("R11-F71 enforces >85% green rate, verified lockfile, and canary PR for breaking deps", () => {
    const ok = evaluateDepMigrationSwarm(
      {
        repoSlug: "acme/web",
        ecosystem: "pnpm",
        packageName: "react",
        fromVersion: "18.3.0",
        toVersion: "19.0.0",
        cveIds: ["CVE-2026-10001"],
        breakingChange: true,
        stagedCanaryPr: true,
        lockfileDiffVerified: true,
        greenUpgradePrRatePct: 91,
      },
      "ws-a"
    );
    expect(ok.canaryRequired).toBe(true);
    expect(ok.slaCompliant).toBe(true);
    expect(ok.lockfileDigestSha256).toMatch(/^[a-f0-9]{64}$/);

    const bad = evaluateDepMigrationSwarm(
      {
        repoSlug: "acme/web",
        ecosystem: "pnpm",
        packageName: "react",
        fromVersion: "18.3.0",
        toVersion: "19.0.0",
        cveIds: [],
        breakingChange: true,
        stagedCanaryPr: false,
        lockfileDiffVerified: true,
        greenUpgradePrRatePct: 92,
      },
      "ws-a"
    );
    expect(bad.slaCompliant).toBe(false);
  });

  it("R11-F72 enforces <1s spawn latency and triggers clarifier on vague prompts", () => {
    const vague = evaluateChatSwarmBridge(
      {
        channelId: "eng",
        messageId: "m1",
        promptText: "fix prod bug",
        inheritedAclRoles: ["member"],
        spawnLatencyMs: 320,
        autoSpecClarifierApplied: false,
      },
      "ws-a",
      SECRET
    );
    expect(vague.isVaguePrompt).toBe(true);
    expect(vague.clarifierTriggered).toBe(true);
    expect(vague.slaCompliant).toBe(true);
    expect(vague.dispatchSealHmac).toMatch(/^[a-f0-9]{64}$/);
  });

  it("R11-F73 detects webhook sequence gaps and enforces <2s sync + reconcile cron", () => {
    const gapWithCron = evaluatePlaneEpicSync(
      {
        planeProjectId: "p1",
        epicId: "EPIC-1",
        swarmRunId: "run-1",
        direction: "bidirectional",
        syncLatencyMs: 850,
        webhookSequence: 15,
        lastReconciledSequence: 10,
        reconcileCronEnabled: true,
      },
      "ws-a",
      SECRET
    );
    expect(gapWithCron.webhookGapDetected).toBe(true);
    expect(gapWithCron.slaCompliant).toBe(true);

    const gapNoCron = evaluatePlaneEpicSync(
      {
        planeProjectId: "p1",
        epicId: "EPIC-1",
        swarmRunId: "run-1",
        direction: "bidirectional",
        syncLatencyMs: 850,
        webhookSequence: 15,
        lastReconciledSequence: 10,
        reconcileCronEnabled: false,
      },
      "ws-a",
      SECRET
    );
    expect(gapNoCron.slaCompliant).toBe(false);
  });

  it("R11-F74 deduplicates alert storms by normalized stack hash and enforces draft-PR only", () => {
    const a = evaluateOncallTriage(
      {
        alertSource: "sentry",
        serviceName: "checkout",
        stackTrace: "Error: timeout at checkout.ts:12:4",
        draftPrOnly: true,
        autoDeployRequested: false,
        triageLatencyMs: 120_000,
        duplicateAlertCount: 12,
      },
      "ws-a",
      SECRET
    );
    const b = evaluateOncallTriage(
      {
        alertSource: "sentry",
        serviceName: "checkout",
        stackTrace: "Error: timeout at checkout.ts:99:1",
        draftPrOnly: true,
        autoDeployRequested: false,
        triageLatencyMs: 90_000,
        duplicateAlertCount: 3,
      },
      "ws-a",
      SECRET
    );
    expect(a.stackHashSha256).toBe(b.stackHashSha256);
    expect(a.alertStormDeduped).toBe(true);
    expect(a.autoDeployBlocked).toBe(true);
    expect(a.slaCompliant).toBe(true);
  });

  it("R11-F75 encrypts ephemeral creds with AES-256-GCM and avoids flaky css_legacy selectors", () => {
    const res = evaluateVisualE2e(
      {
        previewUrl: "https://preview.example.com",
        routePath: "/dashboard",
        ephemeralTestCredsToken: "ephem-secret-xyz-123",
        selectorStrategy: "axtree",
        uiBugCatchRatePct: 94,
        assertionsPassed: 19,
        assertionsTotal: 20,
        visualDiffScorePct: 0.2,
      },
      "ws-a",
      SECRET
    );
    expect(res.flakySelectorAvoided).toBe(true);
    expect(res.slaCompliant).toBe(true);
    expect(decryptAes256Gcm(res.encryptedEphemeralCreds, SECRET)).toBe(
      "ephem-secret-xyz-123"
    );
    expect(() =>
      evaluateVisualE2e(
        {
          previewUrl: "https://preview.example.com",
          routePath: "/dashboard",
          ephemeralTestCredsToken: "ephem-secret-xyz-123",
          selectorStrategy: "axtree",
          uiBugCatchRatePct: 94,
          assertionsPassed: 25,
          assertionsTotal: 20,
          visualDiffScorePct: 0.2,
        },
        "ws-a",
        SECRET
      )
    ).toThrow(/assertionsPassed/);
  });

  it("builds CloudEvents 1.0, SSE stream, and enforces rate limit / circuit breaker", () => {
    const ev = buildBatch15CloudEvent({
      featureId: "R11-F71",
      tenantId: "ws-a",
      action: "created",
      recordId: "rec-1",
      data: { slaCompliant: true },
    });
    expect(ev.specversion).toBe("1.0");
    const sse = formatBatch15SseStream([ev]);
    expect(sse).toContain("event: r11.batch15");

    const ctrl = new Batch15ResilienceController({
      maxTokens: 1,
      refillPerSec: 0,
      failureThreshold: 2,
      cooldownMs: 5000,
    });
    expect(ctrl.consumeRateLimit("ws-a:R11-F71", 1000)).toBe(true);
    expect(ctrl.consumeRateLimit("ws-a:R11-F71", 1000)).toBe(false);
    ctrl.recordFailure("ws-a:R11-F71", 1000);
    expect(ctrl.isCircuitOpen("ws-a:R11-F71", 1000)).toBe(false);
    ctrl.recordFailure("ws-a:R11-F71", 1000);
    expect(ctrl.isCircuitOpen("ws-a:R11-F71", 2000)).toBe(true);
    expect(ctrl.isCircuitOpen("ws-a:R11-F71", 7000)).toBe(false);
  });
});

describe("PgBatch15Repository", () => {
  it("supports atomic ON CONFLICT idempotency, optimistic conflict, and tenant-scoped delete", async () => {
    let callIdx = 0;
    const sampleRow = {
      id: "id-1",
      tenant_id: "ws-1",
      idempotency_key: "idem-1",
      status: "active",
      payload_json: { ok: true },
      audit_checksum: "abc",
      version: 1,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
    };

    const db: PgExecutor = {
      async query<R extends Record<string, unknown>>(
        sql: string
      ): Promise<PgQueryResult<R>> {
        callIdx += 1;
        if (sql.includes("INSERT INTO agentic_human_dep_migrations_f71")) {
          if (callIdx === 1) {
            return { rows: [sampleRow as unknown as R], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("WHERE tenant_id = $1 AND idempotency_key = $2")) {
          return { rows: [sampleRow as unknown as R], rowCount: 1 };
        }
        if (sql.includes("UPDATE agentic_human_dep_migrations_f71")) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("SELECT version FROM")) {
          return { rows: [{ version: 2 } as unknown as R], rowCount: 1 };
        }
        if (sql.includes("DELETE FROM")) {
          return { rows: [{ id: "id-1" } as unknown as R], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    const repo = new PgBatch15Repository(db);
    const first = await repo.createIdempotent("R11-F71", {
      tenantId: "ws-1",
      idempotencyKey: "idem-1",
      status: "active",
      payloadJson: { ok: true },
      auditChecksum: "abc",
    });
    expect(first.replayed).toBe(false);

    const second = await repo.createIdempotent("R11-F71", {
      tenantId: "ws-1",
      idempotencyKey: "idem-1",
      status: "active",
      payloadJson: { ok: true },
      auditChecksum: "abc",
    });
    expect(second.replayed).toBe(true);

    const conflict = await repo.updateOptimistic("R11-F71", {
      tenantId: "ws-1",
      id: "id-1",
      expectedVersion: 1,
      status: "paused",
      auditChecksum: "def",
    });
    expect(conflict).toEqual({ kind: "conflict", currentVersion: 2 });

    expect(await repo.deleteById("R11-F71", "ws-1", "id-1")).toBe(true);
  });
});
