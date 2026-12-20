import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch9FeatureKey } from "./repository";

export interface Batch9FeatureSpec {
  readonly key: Batch9FeatureKey;
  readonly featureId: "R11-F41" | "R11-F42" | "R11-F43" | "R11-F44" | "R11-F45";
  readonly title: string;
  readonly contract: string;
  readonly cloudEventType: string;
  readonly restPath: string;
  readonly aliasPath: string;
  readonly slaLabel: string;
}

export const BATCH9_FEATURES: Readonly<Record<Batch9FeatureKey, Batch9FeatureSpec>> = {
  f41: {
    key: "f41",
    featureId: "R11-F41",
    title: "Complexity-Aware Swarm Model Cascade",
    contract: "contracts.swarm.cascade.v1",
    cloudEventType: "com.kestrel.r11.complexity_aware_swarm_model_cascade.v1",
    restPath: "/api/v2/r11/model-cascade",
    aliasPath: "/api/v2/agentic_human/complexity-aware-swarm-model-cascade",
    slaLabel: ">= 55% cost/PR cut + auto-escalate on fail",
  },
  f42: {
    key: "f42",
    featureId: "R11-F42",
    title: "Speculative Parallel Patch Racing",
    contract: "contracts.swarm.patch_race.v1",
    cloudEventType: "com.kestrel.r11.speculative_parallel_patch_racing.v1",
    restPath: "/api/v2/r11/patch-racing",
    aliasPath: "/api/v2/agentic_human/speculative-parallel-patch-racing",
    slaLabel: "3-model P0 race + deterministic winner attestation",
  },
  f43: {
    key: "f43",
    featureId: "R11-F43",
    title: "Token-Budget Circuit Breakers & Loop Killer",
    contract: "contracts.finops.budget_fsm.v1",
    cloudEventType: "com.kestrel.r11.token_budget_circuit_breakers_loop_killer.v1",
    restPath: "/api/v2/r11/budget-breaker",
    aliasPath: "/api/v2/agentic_human/token-budget-circuit-breakers-loop-killer",
    slaLabel: "0 runaway >$10 loops + checkpoint & pause",
  },
  f44: {
    key: "f44",
    featureId: "R11-F44",
    title: "Sub-Second Firecracker MicroVM Snapshot Pool",
    contract: "contracts.sandbox.firecracker.v1",
    cloudEventType: "com.kestrel.r11.sub_second_firecracker_microvm_snapshot_pool.v1",
    restPath: "/api/v2/r11/firecracker-pool",
    aliasPath: "/api/v2/agentic_human/sub-second-firecracker-microvm-snapshot-pool",
    slaLabel: "< 400ms VM restore + KVM isolation",
  },
  f45: {
    key: "f45",
    featureId: "R11-F45",
    title: "Copy-on-Write Git Worktree Swarm Multiplexer",
    contract: "contracts.git.worktree_mux.v1",
    cloudEventType: "com.kestrel.r11.copy_on_write_git_worktree_swarm_multiplexer.v1",
    restPath: "/api/v2/r11/worktree-mux",
    aliasPath: "/api/v2/agentic_human/copy-on-write-git-worktree-swarm-multiplexer",
    slaLabel: "< 150ms worktree spawn + per-agent FS jail",
  },
};

export const F41CreateSchema = z.object({
  taskKind: z.enum(["lint", "unit_test", "refactor", "architecture", "security"]),
  complexityScore: z.number().min(0).max(1),
  priorTestFailed: z.boolean().default(false),
  baselineCostUsd: z.number().positive().max(1000).default(1.0),
  cascadeCostUsd: z.number().min(0).max(1000).default(0.35),
});

export const F42CreateSchema = z.object({
  issuePriority: z.enum(["P0", "P1", "P2"]).default("P0"),
  candidates: z
    .array(
      z.object({
        modelId: z.string().trim().min(2).max(80),
        testsPassed: z.boolean(),
        diffLines: z.number().int().min(1).max(10_000),
        durationMs: z.number().min(1).max(600_000),
        patchDigest: z.string().trim().min(8).max(128),
      })
    )
    .min(1)
    .max(5),
});

export const F43CreateSchema = z.object({
  runId: z.string().trim().min(2).max(120),
  spendUsd: z.number().min(0).max(10_000),
  hardCapUsd: z.number().positive().max(1000).default(10),
  consecutiveIdenticalCalls: z.number().int().min(0).max(100).default(0),
  checkpointCursor: z.string().trim().min(1).max(120).default("ckpt-0"),
});

export const F44CreateSchema = z.object({
  poolName: z.string().trim().min(2).max(120),
  baseImageTag: z.string().trim().min(2).max(120),
  warmSnapshots: z.number().int().min(0).max(500),
  targetWarmSnapshots: z.number().int().min(1).max(500).default(10),
  restoreLatencyMs: z.number().min(1).max(10_000).default(240),
  snapshotAgeHours: z.number().min(0).max(720).default(6),
});

export const F45CreateSchema = z.object({
  repoSlug: z.string().trim().min(3).max(160),
  agentId: z.string().trim().min(2).max(80),
  branchName: z.string().trim().min(2).max(120),
  jailRootPath: z.string().trim().min(2).max(240),
  cowFilesystem: z.enum(["btrfs", "xfs-reflink", "apfs-clone", "overlayfs"]).default("btrfs"),
  spawnLatencyMs: z.number().min(1).max(10_000).default(85),
});

export const Batch9PatchSchema = z.object({
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.string().trim().min(1).max(64).optional(),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch9DeleteSchema = z.object({
  id: z.string().trim().min(1),
});

export function routeSwarmModelCascade(input: z.infer<typeof F41CreateSchema>): {
  readonly selectedTier: "small" | "mid" | "frontier";
  readonly escalated: boolean;
  readonly costCutPercent: number;
  readonly slaMet: boolean;
} {
  let selectedTier: "small" | "mid" | "frontier" =
    input.complexityScore < 0.35 ? "small" : input.complexityScore < 0.72 ? "mid" : "frontier";
  let escalated = false;
  if (input.priorTestFailed && selectedTier !== "frontier") {
    selectedTier = selectedTier === "small" ? "mid" : "frontier";
    escalated = true;
  }
  const costCutPercent = Math.round(
    ((input.baselineCostUsd - input.cascadeCostUsd) / input.baselineCostUsd) * 10_000
  ) / 100;
  return {
    selectedTier,
    escalated,
    costCutPercent,
    slaMet: costCutPercent >= 55,
  };
}

export function adjudicateSpeculativePatchRace(
  input: z.infer<typeof F42CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly raceAllowed: boolean;
  readonly winnerModelId: string | null;
  readonly winnerPatchDigest: string | null;
  readonly winnerSignature: string | null;
  readonly slaMet: boolean;
} {
  const raceAllowed = input.issuePriority === "P0" || input.candidates.length === 1;
  const passing = input.candidates
    .filter((c) => c.testsPassed)
    .sort((a, b) => a.diffLines - b.diffLines || a.durationMs - b.durationMs);
  const winner = passing[0] ?? null;
  const winnerSignature = winner
    ? hmacSha256Hex(`${tenantId}|${winner.modelId}|${winner.patchDigest}`, signingSecret)
    : null;
  return {
    raceAllowed,
    winnerModelId: winner?.modelId ?? null,
    winnerPatchDigest: winner?.patchDigest ?? null,
    winnerSignature,
    slaMet: raceAllowed && winner !== null,
  };
}

export function verifyRaceWinnerSignature(
  tenantId: string,
  modelId: string,
  patchDigest: string,
  candidateSignature: string,
  signingSecret: string
): boolean {
  const expected = hmacSha256Hex(`${tenantId}|${modelId}|${patchDigest}`, signingSecret);
  return constantTimeEqualHex(expected, candidateSignature);
}

export function evaluateTokenBudgetBreaker(
  input: z.infer<typeof F43CreateSchema>,
  tenantId: string
): {
  readonly fsmState: "running" | "checkpoint_paused" | "tripped_killed";
  readonly loopDetected: boolean;
  readonly checkpointDigest: string;
  readonly slaMet: boolean;
} {
  const loopDetected = input.consecutiveIdenticalCalls >= 4;
  const hardCapExceeded = input.spendUsd >= input.hardCapUsd;
  const warnThreshold = input.spendUsd >= input.hardCapUsd * 0.85;
  const fsmState: "running" | "checkpoint_paused" | "tripped_killed" =
    hardCapExceeded || loopDetected
      ? "tripped_killed"
      : warnThreshold
        ? "checkpoint_paused"
        : "running";

  const checkpointDigest = sha256Hex(
    `${tenantId}|${input.runId}|${input.checkpointCursor}|${fsmState}`
  );
  return {
    fsmState,
    loopDetected,
    checkpointDigest,
    slaMet: input.spendUsd <= 10 || fsmState === "tripped_killed",
  };
}

export function planFirecrackerSnapshotPool(input: z.infer<typeof F44CreateSchema>): {
  readonly warmRatio: number;
  readonly rebuildRecommended: boolean;
  readonly snapshotDigest: string;
  readonly slaMet: boolean;
} {
  const warmRatio = Math.round((input.warmSnapshots / input.targetWarmSnapshots) * 100) / 100;
  const rebuildRecommended = input.snapshotAgeHours >= 24;
  const snapshotDigest = canonicalChecksum({
    poolName: input.poolName,
    baseImageTag: input.baseImageTag,
    warmSnapshots: input.warmSnapshots,
    targetWarmSnapshots: input.targetWarmSnapshots,
  });
  return {
    warmRatio,
    rebuildRecommended,
    snapshotDigest,
    slaMet: input.restoreLatencyMs < 400 && !rebuildRecommended,
  };
}

export function allocateCowGitWorktree(
  input: z.infer<typeof F45CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly jailSafe: boolean;
  readonly worktreeLeaseToken: string;
  readonly worktreeDigest: string;
  readonly slaMet: boolean;
} {
  const jailSafe = !input.jailRootPath.includes("..") && input.jailRootPath.startsWith("/");
  const worktreeLeaseToken = hmacSha256Hex(
    `${tenantId}|${input.repoSlug}|${input.agentId}|${input.branchName}`,
    signingSecret
  ).slice(0, 32);
  const worktreeDigest = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    agentId: input.agentId,
    branchName: input.branchName,
    cowFilesystem: input.cowFilesystem,
  });
  return {
    jailSafe,
    worktreeLeaseToken,
    worktreeDigest,
    slaMet: jailSafe && input.spawnLatencyMs < 150,
  };
}

export interface Batch9CloudEvent {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildBatch9CloudEvent(params: {
  readonly id: string;
  readonly feature: Batch9FeatureKey;
  readonly tenantId: string;
  readonly recordId: string;
  readonly action: "created" | "updated" | "deleted";
  readonly data: Record<string, unknown>;
}): Batch9CloudEvent {
  const spec = BATCH9_FEATURES[params.feature];
  return {
    specversion: "1.0",
    id: params.id,
    source: `urn:agentic-human:tenant:${params.tenantId}:${spec.featureId.toLowerCase()}`,
    type: spec.cloudEventType,
    subject: `${spec.featureId}/${params.recordId}/${params.action}`,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    data: params.data,
  };
}

export function buildBatch9SseStream(
  feature: Batch9FeatureKey,
  events: readonly Batch9CloudEvent[]
): Response {
  const encoder = new TextEncoder();
  const spec = BATCH9_FEATURES[feature];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `event: connected\ndata: ${JSON.stringify({ featureId: spec.featureId, contract: spec.contract })}\n\n`
        )
      );
      for (const evt of events) {
        controller.enqueue(
          encoder.encode(`id: ${evt.id}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`)
        );
      }
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-R11-Feature": spec.featureId,
    },
  });
}

interface TenantBucketState {
  tokens: number;
  lastRefillMs: number;
}

interface TenantCircuitState {
  failures: number[];
  openedUntilMs: number;
}

export class Batch9ResilienceController {
  private readonly buckets = new Map<string, TenantBucketState>();
  private readonly circuits = new Map<string, TenantCircuitState>();
  private readonly maxTokens: number;
  private readonly refillPerSec: number;
  private readonly failureThreshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;

  constructor(options?: {
    readonly maxTokens?: number;
    readonly refillPerSec?: number;
    readonly failureThreshold?: number;
    readonly windowMs?: number;
    readonly cooldownMs?: number;
  }) {
    this.maxTokens = options?.maxTokens ?? 30;
    this.refillPerSec = options?.refillPerSec ?? 15;
    this.failureThreshold = options?.failureThreshold ?? 5;
    this.windowMs = options?.windowMs ?? 30_000;
    this.cooldownMs = options?.cooldownMs ?? 30_000;
  }

  consumeRateLimit(tenantId: string, nowMs = Date.now()): { readonly allowed: boolean; readonly remaining: number } {
    const state = this.buckets.get(tenantId) ?? { tokens: this.maxTokens, lastRefillMs: nowMs };
    const elapsedSec = Math.max(0, (nowMs - state.lastRefillMs) / 1000);
    const replenished = Math.min(this.maxTokens, state.tokens + elapsedSec * this.refillPerSec);
    if (replenished < 1) {
      this.buckets.set(tenantId, { tokens: replenished, lastRefillMs: nowMs });
      return { allowed: false, remaining: 0 };
    }
    const nextTokens = replenished - 1;
    this.buckets.set(tenantId, { tokens: nextTokens, lastRefillMs: nowMs });
    return { allowed: true, remaining: Math.floor(nextTokens) };
  }

  isCircuitOpen(tenantId: string, nowMs = Date.now()): boolean {
    const state = this.circuits.get(tenantId);
    if (!state) return false;
    return state.openedUntilMs > nowMs;
  }

  recordFailure(tenantId: string, nowMs = Date.now()): { readonly open: boolean; readonly recentFailures: number } {
    const state = this.circuits.get(tenantId) ?? { failures: [], openedUntilMs: 0 };
    const pruned = state.failures.filter((ts) => nowMs - ts <= this.windowMs);
    pruned.push(nowMs);
    const open = pruned.length >= this.failureThreshold;
    const openedUntilMs = open ? nowMs + this.cooldownMs : state.openedUntilMs;
    this.circuits.set(tenantId, { failures: pruned, openedUntilMs });
    return { open, recentFailures: pruned.length };
  }

  recordSuccess(tenantId: string): void {
    const state = this.circuits.get(tenantId);
    if (state) {
      this.circuits.set(tenantId, { failures: [], openedUntilMs: 0 });
    }
  }
}
