import path from "node:path";
import { z } from "zod";
import {
  canonicalChecksum,
  encryptAes256Gcm,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";

export type Batch14FeatureId =
  | "R11-F66"
  | "R11-F67"
  | "R11-F68"
  | "R11-F69"
  | "R11-F70";

export interface Batch14FeatureMeta {
  readonly featureId: Batch14FeatureId;
  readonly contract: string;
  readonly route: string;
  readonly aliasRoute: string;
  readonly title: string;
}

export const BATCH14_FEATURE_META: Readonly<
  Record<Batch14FeatureId, Batch14FeatureMeta>
> = {
  "R11-F66": {
    featureId: "R11-F66",
    contract: "contracts.verification.formal_contract.v1",
    route: "/api/v2/r11/formal-verification",
    aliasRoute: "/api/v2/agentic_human/formal-contract-property-based-verification-node",
    title: "Formal Contract & Property-Based Verification Node",
  },
  "R11-F67": {
    featureId: "R11-F67",
    contract: "contracts.eval.swebench_harness.v1",
    route: "/api/v2/r11/swebench-eval",
    aliasRoute: "/api/v2/agentic_human/continuous-repo-specific-swe-bench-eval-harness",
    title: "Continuous Repo-Specific SWE-Bench Eval Harness",
  },
  "R11-F68": {
    featureId: "R11-F68",
    contract: "contracts.git.provider_fabric.v1",
    route: "/api/v2/r11/git-fabric",
    aliasRoute: "/api/v2/agentic_human/provider-agnostic-git-fabric-gh-gl-bitbucket-gitea",
    title: "Provider-Agnostic Git Fabric (GH/GL/Bitbucket/Gitea)",
  },
  "R11-F69": {
    featureId: "R11-F69",
    contract: "contracts.security.ai_provenance.v1",
    route: "/api/v2/r11/ai-provenance",
    aliasRoute: "/api/v2/agentic_human/cryptographic-provenance-ai-code-sbom-attestation",
    title: "Cryptographic Provenance & AI-Code SBOM Attestation",
  },
  "R11-F70": {
    featureId: "R11-F70",
    contract: "contracts.security.rebac_path_policy.v1",
    route: "/api/v2/r11/rebac-path-policy",
    aliasRoute: "/api/v2/agentic_human/granular-r22-rebac-path-branch-tool-policies",
    title: "Granular R22 ReBAC Path, Branch & Tool Policies",
  },
};

// ---------------------------------------------------------------------------
// Zod Schemas (R11-F66..R11-F70)
// ---------------------------------------------------------------------------

export const F66CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  prNumber: z.number().int().min(1),
  solver: z.enum(["proptest", "z3", "kani"]),
  invariantsChecked: z.number().int().min(1).max(10_000),
  invariantViolations: z.number().int().min(0).max(10_000),
  solverDurationMs: z.number().min(0).max(600_000),
  proofArtifactAttached: z.boolean().default(true),
});

export const F67CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  modelId: z.string().min(2).max(128),
  modelCutoffDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  evalCommitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tasksTotal: z.number().int().min(1).max(5000),
  tasksResolved: z.number().int().min(0).max(5000),
  weeklyScheduleEnabled: z.boolean().default(true),
});

export const F68CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  provider: z.enum(["github", "gitlab", "bitbucket", "gitea"]),
  repoSlug: z.string().min(3).max(160),
  r22ScopedToken: z.string().min(8).max(512),
  supportedCapabilities: z
    .array(
      z.enum([
        "clone",
        "branch",
        "pull_request",
        "review_comment",
        "webhook",
        "status_check",
      ])
    )
    .min(1)
    .max(6),
  contractTestsPassed: z.boolean(),
});

export const F69CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  prNumber: z.number().int().min(1),
  commitSha: z.string().regex(/^[a-f0-9]{7,40}$/i),
  modelId: z.string().min(2).max(128),
  aiLinesAdded: z.number().int().min(0).max(1_000_000),
  humanLinesAdded: z.number().int().min(0).max(1_000_000),
  slsaLevel: z.enum(["L1", "L2", "L3"]).default("L3"),
  sbomDependenciesCount: z.number().int().min(0).max(50_000),
});

export const F70CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  branch: z.string().min(1).max(128),
  requestedPath: z.string().min(1).max(320),
  toolName: z.string().min(1).max(128),
  deniedPathPrefixes: z.array(z.string().min(1).max(160)).min(1).max(100),
  deniedTools: z.array(z.string().min(1).max(128)).max(100).default([]),
  policyEvalLatencyMs: z.number().min(0).max(500),
});

export const Batch14PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "completed", "archived"]).optional(),
  notes: z.string().max(1000).optional(),
});

// ---------------------------------------------------------------------------
// Domain Engines (Real Node/WebCrypto + Exact Roadmap SLAs)
// ---------------------------------------------------------------------------

export function evaluateFormalVerification(
  input: z.infer<typeof F66CreateSchema>,
  tenantId: string
): {
  readonly boundedBudgetMs: number;
  readonly solverTimedOut: boolean;
  readonly proofArtifactSha256: string;
  readonly slaCompliant: boolean;
} {
  const boundedBudgetMs = 60_000;
  const solverTimedOut = input.solverDurationMs > boundedBudgetMs;
  const proofArtifactSha256 = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    prNumber: input.prNumber,
    solver: input.solver,
    invariantsChecked: input.invariantsChecked,
    invariantViolations: input.invariantViolations,
    solverDurationMs: input.solverDurationMs,
  });
  const slaCompliant =
    input.invariantViolations === 0 &&
    !solverTimedOut &&
    input.proofArtifactAttached;

  return {
    boundedBudgetMs,
    solverTimedOut,
    proofArtifactSha256,
    slaCompliant,
  };
}

export function evaluateSweBenchHarness(
  input: z.infer<typeof F67CreateSchema>,
  tenantId: string
): {
  readonly resolveRatePct: number;
  readonly leakageFree: boolean;
  readonly benchmarkDigestSha256: string;
  readonly slaCompliant: boolean;
} {
  if (input.tasksResolved > input.tasksTotal) {
    throw new Error("tasksResolved cannot exceed tasksTotal");
  }
  const leakageFree = input.evalCommitDate > input.modelCutoffDate;
  const resolveRatePct = Number(
    ((input.tasksResolved / input.tasksTotal) * 100).toFixed(2)
  );
  const benchmarkDigestSha256 = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    modelId: input.modelId,
    modelCutoffDate: input.modelCutoffDate,
    evalCommitDate: input.evalCommitDate,
    tasksTotal: input.tasksTotal,
    tasksResolved: input.tasksResolved,
  });
  const slaCompliant = leakageFree && input.weeklyScheduleEnabled;

  return {
    resolveRatePct,
    leakageFree,
    benchmarkDigestSha256,
    slaCompliant,
  };
}

export function evaluateGitFabricAdapter(
  input: z.infer<typeof F68CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly parityScorePct: number;
  readonly encryptedScopedToken: string;
  readonly parityDigestSha256: string;
  readonly slaCompliant: boolean;
} {
  const uniqueCaps = new Set(input.supportedCapabilities);
  const parityScorePct = Number(((uniqueCaps.size / 6) * 100).toFixed(2));
  const encryptedScopedToken = encryptAes256Gcm(
    input.r22ScopedToken,
    signingSecret
  );
  const parityDigestSha256 = canonicalChecksum({
    tenantId,
    provider: input.provider,
    repoSlug: input.repoSlug,
    capabilities: [...uniqueCaps].sort(),
    contractTestsPassed: input.contractTestsPassed,
  });
  const slaCompliant = parityScorePct === 100 && input.contractTestsPassed;

  return {
    parityScorePct,
    encryptedScopedToken,
    parityDigestSha256,
    slaCompliant,
  };
}

export function evaluateAiProvenance(
  input: z.infer<typeof F69CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly aiSharePct: number;
  readonly inTotoPredicateDigest: string;
  readonly commitTrailer: string;
  readonly slsaAttestationHmac: string;
  readonly slaCompliant: boolean;
} {
  const totalLines = input.aiLinesAdded + input.humanLinesAdded;
  const aiSharePct =
    totalLines > 0
      ? Number(((input.aiLinesAdded / totalLines) * 100).toFixed(2))
      : 0;
  const inTotoPredicateDigest = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    prNumber: input.prNumber,
    commitSha: input.commitSha,
    modelId: input.modelId,
    aiLinesAdded: input.aiLinesAdded,
    humanLinesAdded: input.humanLinesAdded,
    slsaLevel: input.slsaLevel,
    sbomDependenciesCount: input.sbomDependenciesCount,
  });
  const slsaAttestationHmac = hmacSha256Hex(
    signingSecret,
    `f69:${tenantId}:${input.commitSha}:${input.slsaLevel}:${inTotoPredicateDigest}`
  );
  // Survives rebase when git notes are stripped
  const commitTrailer = `AI-Provenance-Receipt: ${input.slsaLevel}:${slsaAttestationHmac.slice(0, 32)}`;
  const slaCompliant = input.slsaLevel === "L3";

  return {
    aiSharePct,
    inTotoPredicateDigest,
    commitTrailer,
    slsaAttestationHmac,
    slaCompliant,
  };
}

export function evaluateRebacPathPolicy(
  input: z.infer<typeof F70CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly canonicalPath: string;
  readonly symlinkTraversalDetected: boolean;
  readonly decision: "allow" | "deny";
  readonly denyReason: string | null;
  readonly decisionSealHmac: string;
  readonly slaCompliant: boolean;
} {
  const raw = input.requestedPath.replace(/\\/g, "/");
  const symlinkTraversalDetected =
    raw.includes("..") || raw.startsWith("/") || raw.includes("\0");
  const normalized = path.posix
    .normalize(`/${raw}`)
    .replace(/^\/+/, "");

  let decision: "allow" | "deny" = "allow";
  let denyReason: string | null = null;

  if (symlinkTraversalDetected) {
    decision = "deny";
    denyReason = "Path traversal or absolute symlink escape blocked";
  } else if (input.deniedTools.includes(input.toolName)) {
    decision = "deny";
    denyReason = `Tool '${input.toolName}' denied by R22 policy`;
  } else {
    const matchedPrefix = input.deniedPathPrefixes.find((prefix) => {
      const cleanPrefix = path.posix
        .normalize(`/${prefix.replace(/\\/g, "/")}`)
        .replace(/^\/+/, "");
      return (
        normalized === cleanPrefix ||
        normalized.startsWith(
          cleanPrefix.endsWith("/") ? cleanPrefix : `${cleanPrefix}/`
        )
      );
    });
    if (matchedPrefix) {
      decision = "deny";
      denyReason = `Protected path '${matchedPrefix}' blocked by zero-trust ACL`;
    }
  }

  const decisionSealHmac = hmacSha256Hex(
    signingSecret,
    `f70:${tenantId}:${input.repoSlug}:${input.branch}:${normalized}:${input.toolName}:${decision}`
  );
  const slaCompliant = input.policyEvalLatencyMs < 5;

  return {
    canonicalPath: normalized,
    symlinkTraversalDetected,
    decision,
    denyReason,
    decisionSealHmac,
    slaCompliant,
  };
}

// ---------------------------------------------------------------------------
// CloudEvents 1.0 + SSE + Per-Tenant Resilience Controller (429 / 503)
// ---------------------------------------------------------------------------

export function buildBatch14CloudEvent(input: {
  readonly featureId: Batch14FeatureId;
  readonly tenantId: string;
  readonly action: string;
  readonly recordId: string;
  readonly data: Record<string, unknown>;
}): Record<string, unknown> {
  const meta = BATCH14_FEATURE_META[input.featureId];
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

export function formatBatch14SseStream(
  events: readonly Record<string, unknown>[]
): string {
  return events
    .map(
      (ev, idx) =>
        `id: ${idx + 1}\nevent: r11.batch14\ndata: ${JSON.stringify(ev)}\n\n`
    )
    .join("");
}

export class Batch14ResilienceController {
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
