import { z } from "zod";
import { canonicalChecksum, hmacSha256Hex, sha256Hex } from "../crypto";

export type Batch16FeatureId =
  | "R11-F76"
  | "R11-F77"
  | "R11-F78"
  | "R11-F79"
  | "R11-F80";

export interface Batch16FeatureMeta {
  readonly featureId: Batch16FeatureId;
  readonly contract: string;
  readonly route: string;
  readonly aliasRoute: string;
  readonly title: string;
}

export const BATCH16_FEATURE_META: Readonly<
  Record<Batch16FeatureId, Batch16FeatureMeta>
> = {
  "R11-F76": {
    featureId: "R11-F76",
    contract: "contracts.finops.velocity_cost_per_pr.v1",
    route: "/api/v2/r11/finops-velocity",
    aliasRoute:
      "/api/v2/agentic_human/team-engineering-velocity-cost-per-merged-pr-finops",
    title: "Team Engineering-Velocity & Cost-Per-Merged-PR FinOps",
  },
  "R11-F77": {
    featureId: "R11-F77",
    contract: "contracts.ecosystem.swarm_marketplace_sdk.v1",
    route: "/api/v2/r11/swarm-marketplace",
    aliasRoute:
      "/api/v2/agentic_human/self-hosted-swarm-marketplace-custom-agent-sdk",
    title: "Self-Hosted Swarm Marketplace & Custom Agent SDK",
  },
  "R11-F78": {
    featureId: "R11-F78",
    contract: "contracts.federation.oss_bounty_swarm.v1",
    route: "/api/v2/r11/oss-bounty-swarm",
    aliasRoute:
      "/api/v2/agentic_human/cross-org-federated-open-source-bounty-swarm",
    title: "Cross-Org Federated Open-Source Bounty Swarm",
  },
  "R11-F79": {
    featureId: "R11-F79",
    contract: "contracts.ai.openweight_unit_economics.v1",
    route: "/api/v2/r11/openweight-economics",
    aliasRoute:
      "/api/v2/agentic_human/open-weight-ai-model-research-unit-economics",
    title: "Open-Weight AI Model Research & Unit Economics",
  },
  "R11-F80": {
    featureId: "R11-F80",
    contract: "contracts.agent.autonomous_nl_execution.v1",
    route: "/api/v2/r11/autonomous-nl-exec",
    aliasRoute:
      "/api/v2/agentic_human/autonomous-natural-language-ai-execution",
    title: "Autonomous Natural-Language AI Execution",
  },
};

export const QUARANTINED_MODEL_PATTERNS = [
  "qwen3.8-max",
  "flash-next",
  "kimi-k3.1-pro",
  "kimi k3.1 pro",
  "jina-reranker-v3.5",
  "jina reranker v3.5",
] as const;

// ---------------------------------------------------------------------------
// Zod Schemas (R11-F76..R11-F80)
// ---------------------------------------------------------------------------

export const F76CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  orgSlug: z.string().min(2).max(128),
  periodLabel: z.string().min(4).max(32),
  mergedPrCount: z.number().int().min(1).max(100_000),
  revertedPrCount: z.number().int().min(0).max(100_000),
  totalSpendUsd: z.number().min(0).max(10_000_000),
  baselineProprietaryCostPerPrUsd: z.number().min(0.01).max(1000).default(2.5),
});

export const F77CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  packSlug: z.string().min(3).max(128),
  domain: z.enum(["dba", "ios", "iac", "security", "frontend", "backend"]),
  sdkVersion: z.string().min(3).max(32),
  executionRuntime: z.enum(["firecracker", "docker_host", "host_shell"]),
  bundleSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  catalogPackCount: z.number().int().min(1).max(10_000).default(52),
});

export const F78CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  upstreamRepo: z.string().min(3).max(160),
  cveId: z.string().regex(/^CVE-\d{4}-\d{4,}$/i),
  federatedOrgs: z.array(z.string().min(2).max(64)).min(2).max(50),
  cleanRoomForkIsolated: z.boolean(),
  repoGuidelinesPassed: z.boolean(),
  turnaroundMs: z.number().min(0).max(604_800_000),
  bountyUsd: z.number().min(0).max(1_000_000).default(2500),
});

export const F79CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  modelName: z.string().min(3).max(160),
  weightLicense: z.enum([
    "Apache-2.0",
    "MIT",
    "CC-BY-NC-4.0",
    "MaaS-Restricted",
  ]),
  gpuTier: z.enum(["A40", "L40S", "L4", "H100"]),
  cachedInputTokens: z.number().int().min(0).max(10_000_000),
  outputTokens: z.number().int().min(1).max(1_000_000),
  blendedCostPerPrUsd: z.number().min(0.001).max(100),
  proprietaryBaselineUsd: z.number().min(0.1).max(100).default(2.5),
});

export const F80CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  customerPersona: z.enum([
    "staff_eng",
    "release_mgr",
    "cross_border_pm",
    "incident_cmdr",
    "agency_lead",
  ]),
  naturalLanguagePrompt: z.string().min(8).max(4000),
  mcpTools: z
    .array(
      z.enum([
        "spawn_crdt_room",
        "assign_agent_task",
        "propose_doc_patch",
        "exec_local_daemon_cmd",
        "bridge_weixin_thread",
      ])
    )
    .min(1)
    .max(5),
  maxConcurrentAgents: z.number().int().min(1).max(50),
  daemonSandbox: z.boolean(),
  hitlApprovalRequired: z.boolean().default(true),
  roomTokenCapUsd: z.number().min(0.1).max(100).default(5),
});

export const Batch16PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "completed", "archived"]).optional(),
  notes: z.string().max(1000).optional(),
});

// ---------------------------------------------------------------------------
// Domain Engines (Real Node/WebCrypto + Exact Roadmap SLAs)
// ---------------------------------------------------------------------------

export function evaluateFinopsVelocity(
  input: z.infer<typeof F76CreateSchema>,
  tenantId: string
): {
  readonly costPerMergedPrUsd: number;
  readonly revertRatePct: number;
  readonly savingsVsBaselinePct: number;
  readonly biDigestSha256: string;
  readonly slaCompliant: boolean;
} {
  if (input.revertedPrCount > input.mergedPrCount) {
    throw new Error("revertedPrCount cannot exceed mergedPrCount");
  }
  const costPerMergedPrUsd = Number(
    (input.totalSpendUsd / input.mergedPrCount).toFixed(4)
  );
  const revertRatePct = Number(
    ((input.revertedPrCount / input.mergedPrCount) * 100).toFixed(2)
  );
  const savingsVsBaselinePct = Number(
    (
      ((input.baselineProprietaryCostPerPrUsd - costPerMergedPrUsd) /
        input.baselineProprietaryCostPerPrUsd) *
      100
    ).toFixed(2)
  );
  const biDigestSha256 = canonicalChecksum({
    tenantId,
    orgSlug: input.orgSlug,
    periodLabel: input.periodLabel,
    mergedPrCount: input.mergedPrCount,
    revertedPrCount: input.revertedPrCount,
    costPerMergedPrUsd,
  });
  const slaCompliant = revertRatePct <= 10 && costPerMergedPrUsd >= 0;

  return {
    costPerMergedPrUsd,
    revertRatePct,
    savingsVsBaselinePct,
    biDigestSha256,
    slaCompliant,
  };
}

export function evaluateSwarmMarketplacePack(
  input: z.infer<typeof F77CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly firecrackerEnforced: boolean;
  readonly bundleSignatureHmac: string;
  readonly slaCompliant: boolean;
} {
  const firecrackerEnforced = input.executionRuntime === "firecracker";
  const bundleSignatureHmac = hmacSha256Hex(
    `${tenantId}:${input.packSlug}:${input.sdkVersion}:${input.bundleSha256}:${input.executionRuntime}`,
    signingSecret
  );
  const slaCompliant = firecrackerEnforced && input.catalogPackCount > 50;

  return {
    firecrackerEnforced,
    bundleSignatureHmac,
    slaCompliant,
  };
}

export function evaluateOssBountySwarm(
  input: z.infer<typeof F78CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly within24hSla: boolean;
  readonly federatedRoomSealHmac: string;
  readonly slaCompliant: boolean;
} {
  const within24hSla = input.turnaroundMs < 86_400_000;
  const federatedRoomSealHmac = hmacSha256Hex(
    `${tenantId}:${input.upstreamRepo}:${input.cveId}:${[...input.federatedOrgs].sort().join(",")}`,
    signingSecret
  );
  const slaCompliant =
    within24hSla && input.cleanRoomForkIsolated && input.repoGuidelinesPassed;

  return {
    within24hSla,
    federatedRoomSealHmac,
    slaCompliant,
  };
}

export function evaluateOpenWeightEconomics(
  input: z.infer<typeof F79CreateSchema>,
  tenantId: string
): {
  readonly isQuarantinedTrap: boolean;
  readonly commercialSafeLicense: boolean;
  readonly grossMarginPct: number;
  readonly economicsDigestSha256: string;
  readonly slaCompliant: boolean;
} {
  const normalizedName = input.modelName.toLowerCase();
  const isQuarantinedTrap = QUARANTINED_MODEL_PATTERNS.some((p) =>
    normalizedName.includes(p)
  );
  const commercialSafeLicense =
    (input.weightLicense === "Apache-2.0" || input.weightLicense === "MIT") &&
    !isQuarantinedTrap;
  const grossMarginPct = Number(
    (
      ((input.proprietaryBaselineUsd - input.blendedCostPerPrUsd) /
        input.proprietaryBaselineUsd) *
      100
    ).toFixed(2)
  );
  const economicsDigestSha256 = canonicalChecksum({
    tenantId,
    modelName: input.modelName,
    weightLicense: input.weightLicense,
    gpuTier: input.gpuTier,
    blendedCostPerPrUsd: input.blendedCostPerPrUsd,
    grossMarginPct,
  });
  const slaCompliant =
    commercialSafeLicense &&
    input.blendedCostPerPrUsd <= 0.25 &&
    grossMarginPct >= 90;

  return {
    isQuarantinedTrap,
    commercialSafeLicense,
    grossMarginPct,
    economicsDigestSha256,
    slaCompliant,
  };
}

export function evaluateAutonomousNlExecution(
  input: z.infer<typeof F80CreateSchema>,
  tenantId: string,
  actorId: string,
  signingSecret: string
): {
  readonly guardrailsSatisfied: boolean;
  readonly opLogSealHmac: string;
  readonly promptDigestSha256: string;
  readonly slaCompliant: boolean;
} {
  const guardrailsSatisfied =
    input.maxConcurrentAgents <= 5 && input.daemonSandbox;
  const promptDigestSha256 = sha256Hex(
    `${tenantId}:${input.customerPersona}:${input.naturalLanguagePrompt}`
  );
  const opLogSealHmac = hmacSha256Hex(
    `${tenantId}:${actorId}:${promptDigestSha256}:${[...input.mcpTools].sort().join(",")}`,
    signingSecret
  );
  const slaCompliant = guardrailsSatisfied && input.hitlApprovalRequired;

  return {
    guardrailsSatisfied,
    opLogSealHmac,
    promptDigestSha256,
    slaCompliant,
  };
}

// ---------------------------------------------------------------------------
// CloudEvents 1.0 + SSE + Per-Tenant Resilience Controller (429 / 503)
// ---------------------------------------------------------------------------

export function buildBatch16CloudEvent(input: {
  readonly featureId: Batch16FeatureId;
  readonly tenantId: string;
  readonly action: string;
  readonly recordId: string;
  readonly data: Record<string, unknown>;
}): Record<string, unknown> {
  const meta = BATCH16_FEATURE_META[input.featureId];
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

export function formatBatch16SseStream(
  events: readonly Record<string, unknown>[]
): string {
  return events
    .map(
      (ev, idx) =>
        `id: ${idx + 1}\nevent: r11.batch16\ndata: ${JSON.stringify(ev)}\n\n`
    )
    .join("");
}

export class Batch16ResilienceController {
  private readonly buckets = new Map<
    string,
    { tokens: number; updatedAt: number }
  >();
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
