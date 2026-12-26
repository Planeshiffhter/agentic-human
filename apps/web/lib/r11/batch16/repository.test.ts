import { describe, expect, it } from "vitest";
import type { PgExecutor, PgQueryResult } from "../db";
import {
  Batch16ResilienceController,
  buildBatch16CloudEvent,
  evaluateAutonomousNlExecution,
  evaluateFinopsVelocity,
  evaluateOpenWeightEconomics,
  evaluateOssBountySwarm,
  evaluateSwarmMarketplacePack,
  formatBatch16SseStream,
} from "./domain";
import { PgBatch16Repository } from "./repository";

const SECRET = "test-signing-secret-batch16-32-chars-minimum!";

describe("Batch 16 domain engines & crypto invariants", () => {
  it("R11-F76 computes exact $/merged PR and anti-LOC-gaming revert rate", () => {
    const res = evaluateFinopsVelocity(
      {
        orgSlug: "acme-eng",
        periodLabel: "2026-W51",
        mergedPrCount: 100,
        revertedPrCount: 4,
        totalSpendUsd: 15,
        baselineProprietaryCostPerPrUsd: 2.5,
      },
      "ws-a"
    );
    expect(res.costPerMergedPrUsd).toBe(0.15);
    expect(res.revertRatePct).toBe(4);
    expect(res.savingsVsBaselinePct).toBe(94);
    expect(res.slaCompliant).toBe(true);
    expect(res.biDigestSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("R11-F77 enforces Firecracker-only runtime and >50 typed packs", () => {
    const ok = evaluateSwarmMarketplacePack(
      {
        packSlug: "dba-pack",
        domain: "dba",
        sdkVersion: "1.0.0",
        executionRuntime: "firecracker",
        bundleSha256: "a".repeat(64),
        catalogPackCount: 55,
      },
      "ws-a",
      SECRET
    );
    expect(ok.firecrackerEnforced).toBe(true);
    expect(ok.slaCompliant).toBe(true);
    expect(ok.bundleSignatureHmac).toMatch(/^[a-f0-9]{64}$/);
  });

  it("R11-F78 enforces <24h turnaround, clean-room fork, and upstream guidelines", () => {
    const ok = evaluateOssBountySwarm(
      {
        upstreamRepo: "oss/lib",
        cveId: "CVE-2026-55555",
        federatedOrgs: ["org-a", "org-b"],
        cleanRoomForkIsolated: true,
        repoGuidelinesPassed: true,
        turnaroundMs: 3600_000,
        bountyUsd: 3000,
      },
      "ws-a",
      SECRET
    );
    expect(ok.within24hSla).toBe(true);
    expect(ok.slaCompliant).toBe(true);
    expect(ok.federatedRoomSealHmac).toMatch(/^[a-f0-9]{64}$/);
  });

  it("R11-F79 approves Apache-2.0/MIT models with >=90% margin and blocks quarantined traps", () => {
    const ok = evaluateOpenWeightEconomics(
      {
        modelName: "Qwen3-Coder-30B-A3B-Instruct",
        weightLicense: "Apache-2.0",
        gpuTier: "L40S",
        cachedInputTokens: 120_000,
        outputTokens: 12_000,
        blendedCostPerPrUsd: 0.15,
        proprietaryBaselineUsd: 2.5,
      },
      "ws-a"
    );
    expect(ok.commercialSafeLicense).toBe(true);
    expect(ok.grossMarginPct).toBe(94);
    expect(ok.slaCompliant).toBe(true);

    const trap = evaluateOpenWeightEconomics(
      {
        modelName: "Kimi K3.1 Pro",
        weightLicense: "Apache-2.0",
        gpuTier: "H100",
        cachedInputTokens: 120_000,
        outputTokens: 12_000,
        blendedCostPerPrUsd: 0.15,
        proprietaryBaselineUsd: 2.5,
      },
      "ws-a"
    );
    expect(trap.isQuarantinedTrap).toBe(true);
    expect(trap.commercialSafeLicense).toBe(false);
  });

  it("R11-F80 enforces maxConcurrentAgents<=5, daemonSandbox, and actor-stamped HMAC op-log", () => {
    const res = evaluateAutonomousNlExecution(
      {
        customerPersona: "staff_eng",
        naturalLanguagePrompt:
          "Co-edit this RFC with 2 engineers and a security agent; flag auth flaws inline.",
        mcpTools: ["spawn_crdt_room", "assign_agent_task", "propose_doc_patch"],
        maxConcurrentAgents: 3,
        daemonSandbox: true,
        hitlApprovalRequired: true,
        roomTokenCapUsd: 5,
      },
      "ws-a",
      "actor-1",
      SECRET
    );
    expect(res.guardrailsSatisfied).toBe(true);
    expect(res.slaCompliant).toBe(true);
    expect(res.opLogSealHmac).toMatch(/^[a-f0-9]{64}$/);
  });

  it("builds CloudEvents 1.0, SSE stream, and enforces rate limit / circuit breaker", () => {
    const ev = buildBatch16CloudEvent({
      featureId: "R11-F80",
      tenantId: "ws-a",
      action: "created",
      recordId: "rec-1",
      data: { slaCompliant: true },
    });
    expect(ev.specversion).toBe("1.0");
    expect(formatBatch16SseStream([ev])).toContain("event: r11.batch16");

    const ctrl = new Batch16ResilienceController({
      maxTokens: 1,
      refillPerSec: 0,
      failureThreshold: 2,
      cooldownMs: 5000,
    });
    expect(ctrl.consumeRateLimit("ws-a:R11-F80", 1000)).toBe(true);
    expect(ctrl.consumeRateLimit("ws-a:R11-F80", 1000)).toBe(false);
    ctrl.recordFailure("ws-a:R11-F80", 1000);
    ctrl.recordFailure("ws-a:R11-F80", 1000);
    expect(ctrl.isCircuitOpen("ws-a:R11-F80", 2000)).toBe(true);
  });
});

describe("PgBatch16Repository", () => {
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
        if (sql.includes("INSERT INTO agentic_human_finops_velocity_f76")) {
          if (callIdx === 1) {
            return { rows: [sampleRow as unknown as R], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes("WHERE tenant_id = $1 AND idempotency_key = $2")) {
          return { rows: [sampleRow as unknown as R], rowCount: 1 };
        }
        if (sql.includes("UPDATE agentic_human_finops_velocity_f76")) {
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

    const repo = new PgBatch16Repository(db);
    const first = await repo.createIdempotent("R11-F76", {
      tenantId: "ws-1",
      idempotencyKey: "idem-1",
      status: "active",
      payloadJson: { ok: true },
      auditChecksum: "abc",
    });
    expect(first.replayed).toBe(false);

    const second = await repo.createIdempotent("R11-F76", {
      tenantId: "ws-1",
      idempotencyKey: "idem-1",
      status: "active",
      payloadJson: { ok: true },
      auditChecksum: "abc",
    });
    expect(second.replayed).toBe(true);

    const conflict = await repo.updateOptimistic("R11-F76", {
      tenantId: "ws-1",
      id: "id-1",
      expectedVersion: 1,
      status: "paused",
      auditChecksum: "def",
    });
    expect(conflict).toEqual({ kind: "conflict", currentVersion: 2 });
    expect(await repo.deleteById("R11-F76", "ws-1", "id-1")).toBe(true);
  });
});
