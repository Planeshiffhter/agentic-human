import { z } from "zod";
import {
  canonicalChecksum,
  encryptAes256Gcm,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";

export type Batch13FeatureId =
  | "R11-F61"
  | "R11-F62"
  | "R11-F63"
  | "R11-F64"
  | "R11-F65";

export interface Batch13FeatureMeta {
  readonly featureId: Batch13FeatureId;
  readonly contract: string;
  readonly route: string;
  readonly aliasRoute: string;
  readonly title: string;
}

export const BATCH13_FEATURE_META: Readonly<
  Record<Batch13FeatureId, Batch13FeatureMeta>
> = {
  "R11-F61": {
    featureId: "R11-F61",
    contract: "contracts.git.pr_remediation.v1",
    route: "/api/v2/r11/pr-remediation",
    aliasRoute: "/api/v2/agentic_human/automated-pr-review-comment-remediation-loop",
    title: "Automated PR Review-Comment Remediation Loop",
  },
  "R11-F62": {
    featureId: "R11-F62",
    contract: "contracts.search.codebase_map.v1",
    route: "/api/v2/r11/codebase-map",
    aliasRoute: "/api/v2/agentic_human/legacy-codebase-archaeological-map-r42-graph-sync",
    title: "Legacy Codebase Archaeological Map (R42 Graph Sync)",
  },
  "R11-F63": {
    featureId: "R11-F63",
    contract: "contracts.security.adversarial_critic.v1",
    route: "/api/v2/r11/adversarial-critic",
    aliasRoute: "/api/v2/agentic_human/adversarial-critic-security-red-team-agent",
    title: "Adversarial Critic & Security Red-Team Agent",
  },
  "R11-F64": {
    featureId: "R11-F64",
    contract: "contracts.ci.mutation_gate.v1",
    route: "/api/v2/r11/mutation-gate",
    aliasRoute: "/api/v2/agentic_human/mutation-testing-edge-case-synthesis-gate",
    title: "Mutation-Testing & Edge-Case Synthesis Gate",
  },
  "R11-F65": {
    featureId: "R11-F65",
    contract: "contracts.ci.deterministic_replay.v1",
    route: "/api/v2/r11/deterministic-replay",
    aliasRoute: "/api/v2/agentic_human/deterministic-execution-replay-flake-bisector",
    title: "Deterministic Execution Replay & Flake Bisector",
  },
};

// ---------------------------------------------------------------------------
// Zod Schemas for R11-F61 through R11-F65
// ---------------------------------------------------------------------------

export const F61CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  prNumber: z.number().int().min(1),
  reviewerId: z.string().min(2).max(128),
  reviewerR22Verified: z.boolean(),
  roundNumber: z.number().int().min(1).max(10),
  commentToPushSec: z.number().min(0).max(3600),
  addressedCommentIds: z.array(z.string().min(1).max(64)).min(1).max(50),
});

export const F62CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  commitSha: z.string().regex(/^[a-f0-9]{7,40}$/i),
  indexerEngine: z.enum(["scip", "tree-sitter", "hybrid"]).default("hybrid"),
  incrementalHookEnabled: z.boolean().default(true),
  hopLatencyMs: z.number().min(0).max(5000),
  symbolEdges: z
    .array(
      z.object({
        fromSymbol: z.string().min(1).max(160),
        toSymbol: z.string().min(1).max(160),
        relation: z.enum(["calls", "imports", "implements", "reads"]),
      })
    )
    .min(1)
    .max(200),
});

export const F63CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  prNumber: z.number().int().min(1),
  seededVulnCount: z.number().int().min(1).max(200),
  findings: z
    .array(
      z.object({
        cweId: z.string().regex(/^CWE-\d+$/),
        owaspCategory: z.string().min(3).max(64),
        severity: z.enum(["low", "medium", "high", "critical"]),
        pocVerified: z.boolean(),
        filePath: z.string().min(1).max(260),
      })
    )
    .min(1)
    .max(200),
});

export const F64CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  runner: z.enum(["stryker", "cargo-mutants", "mutmut"]),
  diffScopedOnly: z.boolean().default(true),
  totalMutants: z.number().int().min(1).max(50_000),
  killedMutants: z.number().int().min(0).max(50_000),
  synthesizedEdgeTests: z.number().int().min(0).max(500).default(0),
});

export const F65CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  snapshotId: z.string().min(3).max(128),
  vcrMockRecorded: z.boolean(),
  vcrCassettePayload: z.string().min(4).max(4096),
  commitHistory: z.array(z.string().min(4).max(64)).min(2).max(128),
  firstFailingIndex: z.number().int().min(0).max(127),
  rerunTraceHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/i)).min(2).max(20),
});

export const Batch13PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "completed", "archived"]).optional(),
  notes: z.string().max(1000).optional(),
});

// ---------------------------------------------------------------------------
// Domain Engines (Real Node/WebCrypto + Exact Roadmap SLAs)
// ---------------------------------------------------------------------------

export function evaluatePrReviewRemediation(
  input: z.infer<typeof F61CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly reviewerR22Verified: boolean;
  readonly loopGuardTriggered: boolean;
  readonly maxAutoRounds: number;
  readonly slaCompliant: boolean;
  readonly patchReceiptHmac: string;
} {
  const maxAutoRounds = 3;
  const loopGuardTriggered = input.roundNumber > maxAutoRounds;
  const slaCompliant =
    input.reviewerR22Verified &&
    !loopGuardTriggered &&
    input.commentToPushSec < 180;

  const patchReceiptHmac = hmacSha256Hex(
    signingSecret,
    `f61:${tenantId}:${input.repoSlug}:${input.prNumber}:${input.reviewerId}:r${input.roundNumber}:${input.addressedCommentIds.join(",")}`
  );

  return {
    reviewerR22Verified: input.reviewerR22Verified,
    loopGuardTriggered,
    maxAutoRounds,
    slaCompliant,
    patchReceiptHmac,
  };
}

export function evaluateCodebaseArchMap(
  input: z.infer<typeof F62CreateSchema>,
  tenantId: string
): {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly hopLatencyMs: number;
  readonly incrementalHookEnabled: boolean;
  readonly slaCompliant: boolean;
  readonly tenantGraphSha256: string;
} {
  const nodes = new Set<string>();
  for (const edge of input.symbolEdges) {
    nodes.add(edge.fromSymbol);
    nodes.add(edge.toSymbol);
  }
  const slaCompliant = input.hopLatencyMs < 50 && input.incrementalHookEnabled;
  const tenantGraphSha256 = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    commitSha: input.commitSha,
    indexerEngine: input.indexerEngine,
    edges: input.symbolEdges,
  });

  return {
    nodeCount: nodes.size,
    edgeCount: input.symbolEdges.length,
    hopLatencyMs: input.hopLatencyMs,
    incrementalHookEnabled: input.incrementalHookEnabled,
    slaCompliant,
    tenantGraphSha256,
  };
}

export function evaluateAdversarialCritic(
  input: z.infer<typeof F63CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly verifiedFindingsCount: number;
  readonly dismissedFalseAlarmsCount: number;
  readonly vulnCatchRatePct: number;
  readonly mergeBlocked: boolean;
  readonly slaCompliant: boolean;
  readonly cisoSignoffHmac: string;
} {
  const verified = input.findings.filter((f) => f.pocVerified);
  const dismissed = input.findings.length - verified.length;
  const vulnCatchRatePct = Number(
    (Math.min(1, verified.length / input.seededVulnCount) * 100).toFixed(2)
  );
  const mergeBlocked = verified.some(
    (f) => f.severity === "high" || f.severity === "critical"
  );
  const slaCompliant = vulnCatchRatePct > 95;

  const cisoSignoffHmac = hmacSha256Hex(
    signingSecret,
    `f63:${tenantId}:${input.repoSlug}:${input.prNumber}:${verified.length}:${vulnCatchRatePct}`
  );

  return {
    verifiedFindingsCount: verified.length,
    dismissedFalseAlarmsCount: dismissed,
    vulnCatchRatePct,
    mergeBlocked,
    slaCompliant,
    cisoSignoffHmac,
  };
}

export function evaluateMutationGate(
  input: z.infer<typeof F64CreateSchema>,
  tenantId: string
): {
  readonly mutationScorePct: number;
  readonly survivingMutants: number;
  readonly diffScopedOnly: boolean;
  readonly slaCompliant: boolean;
  readonly ciReportSha256: string;
} {
  if (input.killedMutants > input.totalMutants) {
    throw new Error("killedMutants cannot exceed totalMutants");
  }
  const survivingMutants = input.totalMutants - input.killedMutants;
  const mutationScorePct = Number(
    ((input.killedMutants / input.totalMutants) * 100).toFixed(2)
  );
  const slaCompliant = mutationScorePct > 80 && input.diffScopedOnly;
  const ciReportSha256 = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    runner: input.runner,
    diffScopedOnly: input.diffScopedOnly,
    totalMutants: input.totalMutants,
    killedMutants: input.killedMutants,
    synthesizedEdgeTests: input.synthesizedEdgeTests,
  });

  return {
    mutationScorePct,
    survivingMutants,
    diffScopedOnly: input.diffScopedOnly,
    slaCompliant,
    ciReportSha256,
  };
}

export function evaluateDeterministicReplay(
  input: z.infer<typeof F65CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly deterministicRerunPct: number;
  readonly bisectedCulpritCommit: string;
  readonly immutableTraceHash: string;
  readonly encryptedVcrCassette: string;
  readonly slaCompliant: boolean;
} {
  if (input.firstFailingIndex >= input.commitHistory.length) {
    throw new Error("firstFailingIndex must be within commitHistory bounds");
  }
  const canonicalTrace = input.rerunTraceHashes[0]!;
  const matchingCount = input.rerunTraceHashes.filter(
    (h) => h.toLowerCase() === canonicalTrace.toLowerCase()
  ).length;
  const deterministicRerunPct = Number(
    ((matchingCount / input.rerunTraceHashes.length) * 100).toFixed(2)
  );
  const bisectedCulpritCommit = input.commitHistory[input.firstFailingIndex]!;
  const immutableTraceHash = sha256Hex(
    `${tenantId}:${input.repoSlug}:${input.snapshotId}:${canonicalTrace}:${bisectedCulpritCommit}`
  );
  const encryptedVcrCassette = encryptAes256Gcm(
    input.vcrCassettePayload,
    signingSecret
  );
  const slaCompliant = input.vcrMockRecorded && deterministicRerunPct === 100;

  return {
    deterministicRerunPct,
    bisectedCulpritCommit,
    immutableTraceHash,
    encryptedVcrCassette,
    slaCompliant,
  };
}

// ---------------------------------------------------------------------------
// CloudEvents 1.0 + SSE + Per-Tenant Resilience Controller (429 / 503)
// ---------------------------------------------------------------------------

export function buildBatch13CloudEvent(input: {
  readonly featureId: Batch13FeatureId;
  readonly tenantId: string;
  readonly action: string;
  readonly recordId: string;
  readonly data: Record<string, unknown>;
}): Record<string, unknown> {
  const meta = BATCH13_FEATURE_META[input.featureId];
  return {
    specversion: "1.0",
    id: sha256Hex(
      `${input.featureId}:${input.tenantId}:${input.recordId}:${input.action}:${Date.now()}`
    ).slice(0, 32),
    source: meta.route,
    type: `${meta.contract}.${input.action}`,
    subject: input.recordId,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    data: {
      tenantId: input.tenantId,
      featureId: input.featureId,
      ...input.data,
    },
  };
}

export function formatBatch13SseStream(
  events: readonly Record<string, unknown>[]
): string {
  return events
    .map(
      (ev, idx) =>
        `id: ${idx + 1}\nevent: r11.batch13\ndata: ${JSON.stringify(ev)}\n\n`
    )
    .join("");
}

export class Batch13ResilienceController {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();
  private readonly breakers = new Map<
    string,
    { failures: number; openUntil: number }
  >();
  private readonly maxTokens: number;
  private readonly refillPerSec: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options?: {
    readonly maxTokens?: number;
    readonly refillPerSec?: number;
    readonly failureThreshold?: number;
    readonly cooldownMs?: number;
  }) {
    this.maxTokens = options?.maxTokens ?? 60;
    this.refillPerSec = options?.refillPerSec ?? 1;
    this.failureThreshold = options?.failureThreshold ?? 3;
    this.cooldownMs = options?.cooldownMs ?? 15_000;
  }

  consumeRateLimit(key: string, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(key) ?? {
      tokens: this.maxTokens,
      updatedAt: nowMs,
    };
    const elapsedSec = Math.max(0, (nowMs - existing.updatedAt) / 1000);
    const refilled = Math.min(
      this.maxTokens,
      existing.tokens + elapsedSec * this.refillPerSec
    );
    if (refilled < 1) {
      this.buckets.set(key, { tokens: refilled, updatedAt: nowMs });
      return false;
    }
    this.buckets.set(key, { tokens: refilled - 1, updatedAt: nowMs });
    return true;
  }

  isCircuitOpen(key: string, nowMs = Date.now()): boolean {
    const state = this.breakers.get(key);
    if (!state) return false;
    if (state.openUntil > nowMs) return true;
    if (state.openUntil > 0 && state.openUntil <= nowMs) {
      this.breakers.set(key, { failures: 0, openUntil: 0 });
    }
    return false;
  }

  recordFailure(key: string, nowMs = Date.now()): void {
    const state = this.breakers.get(key) ?? { failures: 0, openUntil: 0 };
    const nextFailures = state.failures + 1;
    const openUntil =
      nextFailures >= this.failureThreshold ? nowMs + this.cooldownMs : 0;
    this.breakers.set(key, { failures: nextFailures, openUntil });
  }

  recordSuccess(key: string): void {
    this.breakers.set(key, { failures: 0, openUntil: 0 });
  }
}
