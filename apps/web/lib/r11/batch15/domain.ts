import { z } from "zod";
import {
  canonicalChecksum,
  encryptAes256Gcm,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";

export type Batch15FeatureId =
  | "R11-F71"
  | "R11-F72"
  | "R11-F73"
  | "R11-F74"
  | "R11-F75";

export interface Batch15FeatureMeta {
  readonly featureId: Batch15FeatureId;
  readonly contract: string;
  readonly route: string;
  readonly aliasRoute: string;
  readonly title: string;
}

export const BATCH15_FEATURE_META: Readonly<
  Record<Batch15FeatureId, Batch15FeatureMeta>
> = {
  "R11-F71": {
    featureId: "R11-F71",
    contract: "contracts.maintenance.dep_migration_swarm.v1",
    route: "/api/v2/r11/dep-migration",
    aliasRoute:
      "/api/v2/agentic_human/automated-dependency-cve-framework-migration-swarms",
    title: "Automated Dependency, CVE & Framework Migration Swarms",
  },
  "R11-F72": {
    featureId: "R11-F72",
    contract: "contracts.chat.swarm_dispatch_bridge.v1",
    route: "/api/v2/r11/chat-swarm-bridge",
    aliasRoute:
      "/api/v2/agentic_human/r08-enterprise-chat-live-swarm-dispatch-bridge",
    title: "R08 Enterprise Chat Live Swarm-Dispatch Bridge",
  },
  "R11-F73": {
    featureId: "R11-F73",
    contract: "contracts.tracker.plane_epic_sync.v1",
    route: "/api/v2/r11/plane-epic-sync",
    aliasRoute:
      "/api/v2/agentic_human/r40-plane-bidirectional-epic-to-swarm-sync",
    title: "R40 Plane Bidirectional Epic-to-Swarm Sync",
  },
  "R11-F74": {
    featureId: "R11-F74",
    contract: "contracts.ops.oncall_triage.v1",
    route: "/api/v2/r11/oncall-triage",
    aliasRoute:
      "/api/v2/agentic_human/r03-event-driven-autonomous-on-call-triage",
    title: "R03 Event-Driven Autonomous On-Call Triage",
  },
  "R11-F75": {
    featureId: "R11-F75",
    contract: "contracts.qa.visual_e2e_verification.v1",
    route: "/api/v2/r11/visual-e2e",
    aliasRoute:
      "/api/v2/agentic_human/r15-full-stack-e2e-browser-visual-verification",
    title: "R15 Full-Stack E2E Browser Visual Verification",
  },
};

// ---------------------------------------------------------------------------
// Zod Schemas (R11-F71..R11-F75)
// ---------------------------------------------------------------------------

export const F71CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  repoSlug: z.string().min(3).max(160),
  ecosystem: z.enum(["npm", "pnpm", "cargo", "go", "pip", "maven"]),
  packageName: z.string().min(1).max(160),
  fromVersion: z.string().min(1).max(64),
  toVersion: z.string().min(1).max(64),
  cveIds: z.array(z.string().regex(/^CVE-\d{4}-\d{4,}$/i)).max(50).default([]),
  breakingChange: z.boolean().default(false),
  stagedCanaryPr: z.boolean().default(false),
  lockfileDiffVerified: z.boolean().default(true),
  greenUpgradePrRatePct: z.number().min(0).max(100),
});

export const F72CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  channelId: z.string().min(2).max(128),
  messageId: z.string().min(2).max(128),
  promptText: z.string().min(4).max(4000),
  inheritedAclRoles: z.array(z.string().min(1).max(64)).min(1).max(20),
  spawnLatencyMs: z.number().min(0).max(60_000),
  autoSpecClarifierApplied: z.boolean().default(false),
});

export const F73CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  planeProjectId: z.string().min(2).max(128),
  epicId: z.string().min(2).max(128),
  swarmRunId: z.string().min(2).max(128),
  direction: z.enum(["plane_to_swarm", "swarm_to_plane", "bidirectional"]),
  syncLatencyMs: z.number().min(0).max(60_000),
  webhookSequence: z.number().int().min(1),
  lastReconciledSequence: z.number().int().min(0),
  reconcileCronEnabled: z.boolean().default(true),
});

export const F74CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  alertSource: z.enum(["sentry", "pagerduty", "datadog", "opsgenie", "prometheus"]),
  serviceName: z.string().min(2).max(160),
  stackTrace: z.string().min(8).max(8000),
  draftPrOnly: z.boolean().default(true),
  autoDeployRequested: z.boolean().default(false),
  triageLatencyMs: z.number().min(0).max(3_600_000),
  duplicateAlertCount: z.number().int().min(1).max(100_000).default(1),
});

export const F75CreateSchema = z.object({
  idempotencyKey: z.string().min(4).max(128).optional(),
  previewUrl: z.string().url().max(512),
  routePath: z.string().min(1).max(256),
  ephemeralTestCredsToken: z.string().min(8).max(512),
  selectorStrategy: z.enum(["axtree", "role", "css_legacy"]),
  uiBugCatchRatePct: z.number().min(0).max(100),
  assertionsPassed: z.number().int().min(0).max(10_000),
  assertionsTotal: z.number().int().min(1).max(10_000),
  visualDiffScorePct: z.number().min(0).max(100).default(0),
});

export const Batch15PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "paused", "completed", "archived"]).optional(),
  notes: z.string().max(1000).optional(),
});

// ---------------------------------------------------------------------------
// Domain Engines (Real Node/WebCrypto + Exact Roadmap SLAs)
// ---------------------------------------------------------------------------

export function evaluateDepMigrationSwarm(
  input: z.infer<typeof F71CreateSchema>,
  tenantId: string
): {
  readonly canaryRequired: boolean;
  readonly lockfileDigestSha256: string;
  readonly slaCompliant: boolean;
} {
  const canaryRequired = input.breakingChange;
  const canarySatisfied = !canaryRequired || input.stagedCanaryPr;
  const lockfileDigestSha256 = canonicalChecksum({
    tenantId,
    repoSlug: input.repoSlug,
    ecosystem: input.ecosystem,
    packageName: input.packageName,
    fromVersion: input.fromVersion,
    toVersion: input.toVersion,
    cveIds: [...input.cveIds].sort(),
    breakingChange: input.breakingChange,
    stagedCanaryPr: input.stagedCanaryPr,
  });
  const slaCompliant =
    input.greenUpgradePrRatePct > 85 &&
    input.lockfileDiffVerified &&
    canarySatisfied;

  return {
    canaryRequired,
    lockfileDigestSha256,
    slaCompliant,
  };
}

export function evaluateChatSwarmBridge(
  input: z.infer<typeof F72CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly isVaguePrompt: boolean;
  readonly clarifierTriggered: boolean;
  readonly aclDigestSha256: string;
  readonly dispatchSealHmac: string;
  readonly slaCompliant: boolean;
} {
  const wordCount = input.promptText.trim().split(/\s+/).filter(Boolean).length;
  const isVaguePrompt = wordCount < 6;
  const clarifierTriggered = isVaguePrompt || input.autoSpecClarifierApplied;
  const aclDigestSha256 = canonicalChecksum({
    tenantId,
    channelId: input.channelId,
    messageId: input.messageId,
    roles: [...input.inheritedAclRoles].sort(),
  });
  const dispatchSealHmac = hmacSha256Hex(
    `${tenantId}:${input.channelId}:${input.messageId}:${aclDigestSha256}`,
    signingSecret
  );
  const slaCompliant =
    input.spawnLatencyMs < 1000 && (!isVaguePrompt || clarifierTriggered);

  return {
    isVaguePrompt,
    clarifierTriggered,
    aclDigestSha256,
    dispatchSealHmac,
    slaCompliant,
  };
}

export function evaluatePlaneEpicSync(
  input: z.infer<typeof F73CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly webhookGapDetected: boolean;
  readonly syncCursorSha256: string;
  readonly syncSignatureHmac: string;
  readonly slaCompliant: boolean;
} {
  const webhookGapDetected =
    input.webhookSequence - input.lastReconciledSequence > 1;
  const syncCursorSha256 = canonicalChecksum({
    tenantId,
    planeProjectId: input.planeProjectId,
    epicId: input.epicId,
    swarmRunId: input.swarmRunId,
    direction: input.direction,
    webhookSequence: input.webhookSequence,
  });
  const syncSignatureHmac = hmacSha256Hex(
    `${tenantId}:${input.planeProjectId}:${input.epicId}:${syncCursorSha256}`,
    signingSecret
  );
  const slaCompliant =
    input.syncLatencyMs < 2000 &&
    (!webhookGapDetected || input.reconcileCronEnabled);

  return {
    webhookGapDetected,
    syncCursorSha256,
    syncSignatureHmac,
    slaCompliant,
  };
}

export function evaluateOncallTriage(
  input: z.infer<typeof F74CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly stackHashSha256: string;
  readonly alertStormDeduped: boolean;
  readonly draftPrSealHmac: string;
  readonly autoDeployBlocked: boolean;
  readonly slaCompliant: boolean;
} {
  const normalizedStack = input.stackTrace
    .trim()
    .replace(/\bline \d+\b/gi, "line N")
    .replace(/:\d+:\d+/g, ":N:N");
  const stackHashSha256 = sha256Hex(`${input.serviceName}:${normalizedStack}`);
  const alertStormDeduped = input.duplicateAlertCount > 1;
  const autoDeployBlocked = !input.autoDeployRequested && input.draftPrOnly;
  const draftPrSealHmac = hmacSha256Hex(
    `${tenantId}:${input.alertSource}:${input.serviceName}:${stackHashSha256}:draft_only`,
    signingSecret
  );
  const slaCompliant = input.triageLatencyMs < 480_000 && autoDeployBlocked;

  return {
    stackHashSha256,
    alertStormDeduped,
    draftPrSealHmac,
    autoDeployBlocked,
    slaCompliant,
  };
}

export function evaluateVisualE2e(
  input: z.infer<typeof F75CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly assertionPassRatePct: number;
  readonly encryptedEphemeralCreds: string;
  readonly snapshotDigestSha256: string;
  readonly flakySelectorAvoided: boolean;
  readonly slaCompliant: boolean;
} {
  if (input.assertionsPassed > input.assertionsTotal) {
    throw new Error("assertionsPassed cannot exceed assertionsTotal");
  }
  const assertionPassRatePct = Number(
    ((input.assertionsPassed / input.assertionsTotal) * 100).toFixed(2)
  );
  const encryptedEphemeralCreds = encryptAes256Gcm(
    input.ephemeralTestCredsToken,
    signingSecret
  );
  const flakySelectorAvoided = input.selectorStrategy !== "css_legacy";
  const snapshotDigestSha256 = canonicalChecksum({
    tenantId,
    previewUrl: input.previewUrl,
    routePath: input.routePath,
    selectorStrategy: input.selectorStrategy,
    assertionsPassed: input.assertionsPassed,
    assertionsTotal: input.assertionsTotal,
    visualDiffScorePct: input.visualDiffScorePct,
  });
  const slaCompliant =
    input.uiBugCatchRatePct > 90 && flakySelectorAvoided;

  return {
    assertionPassRatePct,
    encryptedEphemeralCreds,
    snapshotDigestSha256,
    flakySelectorAvoided,
    slaCompliant,
  };
}

// ---------------------------------------------------------------------------
// CloudEvents 1.0 + SSE + Per-Tenant Resilience Controller (429 / 503)
// ---------------------------------------------------------------------------

export function buildBatch15CloudEvent(input: {
  readonly featureId: Batch15FeatureId;
  readonly tenantId: string;
  readonly action: string;
  readonly recordId: string;
  readonly data: Record<string, unknown>;
}): Record<string, unknown> {
  const meta = BATCH15_FEATURE_META[input.featureId];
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

export function formatBatch15SseStream(
  events: readonly Record<string, unknown>[]
): string {
  return events
    .map(
      (ev, idx) =>
        `id: ${idx + 1}\nevent: r11.batch15\ndata: ${JSON.stringify(ev)}\n\n`
    )
    .join("");
}

export class Batch15ResilienceController {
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
