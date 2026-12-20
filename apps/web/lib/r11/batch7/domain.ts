import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch7FeatureKey } from "./repository";

export interface Batch7FeatureSpec {
  readonly key: Batch7FeatureKey;
  readonly featureId: "R11-F31" | "R11-F32" | "R11-F33" | "R11-F34" | "R11-F35";
  readonly title: string;
  readonly contract: string;
  readonly cloudEventType: string;
  readonly restPath: string;
  readonly aliasPath: string;
  readonly slaLabel: string;
}

export const BATCH7_FEATURES: Readonly<Record<Batch7FeatureKey, Batch7FeatureSpec>> = {
  f31: {
    key: "f31",
    featureId: "R11-F31",
    title: "Air-Gapped Sovereign Docker/Helm Bundle",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.air_gapped_sovereign_docker_helm_bundle.v1",
    restPath: "/api/v2/r11/sovereign-bundle",
    aliasPath: "/api/v2/agentic_human/air-gapped-sovereign-docker-helm-bundle",
    slaLabel: "< 90s cold cluster boot",
  },
  f32: {
    key: "f32",
    featureId: "R11-F32",
    title: "Sandboxed Plugin & Marketplace Hook Runtime",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.sandboxed_plugin_marketplace_hook_runtime.v1",
    restPath: "/api/v2/r11/plugin-runtime",
    aliasPath: "/api/v2/agentic_human/sandboxed-plugin-marketplace-hook-runtime",
    slaLabel: "< 20ms sandboxed hook cold-start",
  },
  f33: {
    key: "f33",
    featureId: "R11-F33",
    title: "Full i18n, RTL & Regional Compliance Pack",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.full_i18n_rtl_regional_compliance_pack.v1",
    restPath: "/api/v2/r11/i18n-pack",
    aliasPath: "/api/v2/agentic_human/full-i18n-rtl-regional-compliance-pack",
    slaLabel: "< 15KB gzipped per locale bundle",
  },
  f34: {
    key: "f34",
    featureId: "R11-F34",
    title: "Offline-First Responsive PWA & Push Alerts",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.offline_first_responsive_pwa_push_alerts.v1",
    restPath: "/api/v2/r11/pwa-sync",
    aliasPath: "/api/v2/agentic_human/offline-first-responsive-pwa-push-alerts",
    slaLabel: "Lighthouse PWA >= 95",
  },
  f35: {
    key: "f35",
    featureId: "R11-F35",
    title: "Self-Optimizing Autonomous Domain Agent v2",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.self_optimizing_autonomous_domain_agent_v2.v1",
    restPath: "/api/v2/r11/autonomous-agent-v2",
    aliasPath: "/api/v2/agentic_human/self-optimizing-autonomous-domain-agent-v2",
    slaLabel: "< 1.5s sandbox spin-up",
  },
};

export const F31CreateSchema = z.object({
  releaseTag: z.string().trim().min(2).max(64),
  helmChartVersion: z.string().trim().min(3).max(40),
  airGappedRegistry: z.string().trim().min(3).max(160),
  imageDigests: z.array(z.string().trim().min(10).max(160)).min(1).max(30),
  coldBootSeconds: z.number().min(1).max(600).default(48),
});

export const F32CreateSchema = z.object({
  pluginId: z.string().trim().min(2).max(120),
  hookEvent: z.enum(["issue.created", "pr.opened", "workflow.completed", "message.posted"]),
  requestedCapabilities: z.array(z.string().trim().min(2).max(64)).min(1).max(20),
  coldStartMs: z.number().min(0).max(2000).default(9),
});

export const F33CreateSchema = z.object({
  locale: z.string().trim().min(2).max(16),
  regionCompliance: z.enum(["GDPR", "CCPA", "DPDP", "LGPD", "APPI"]).default("GDPR"),
  messages: z.record(z.string(), z.string().min(1).max(500)),
  gzippedBytes: z.number().int().min(1).max(200_000).default(8400),
});

export const F34CreateSchema = z.object({
  deviceId: z.string().trim().min(2).max(120),
  lastSyncCursor: z.string().trim().min(1).max(120),
  queuedMutations: z.number().int().min(0).max(10_000).default(0),
  pushEndpoint: z.string().trim().url().optional(),
  lighthousePwaScore: z.number().min(0).max(100).default(98),
});

export const F35CreateSchema = z.object({
  objective: z.string().trim().min(4).max(500),
  maxSteps: z.number().int().min(1).max(50).default(12),
  tokenBudget: z.number().int().min(500).max(500_000).default(32_000),
  executedSteps: z.array(z.string().trim().min(2).max(160)).min(1).max(50),
  spinUpMs: z.number().min(0).max(10_000).default(640),
});

export const Batch7PatchSchema = z.object({
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.string().trim().min(1).max(64).optional(),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch7DeleteSchema = z.object({
  id: z.string().trim().min(1),
});

export function signSovereignBundleManifest(
  input: z.infer<typeof F31CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly bundleDigest: string;
  readonly manifestSignature: string;
  readonly imageCount: number;
  readonly slaMet: boolean;
} {
  const sortedDigests = Array.from(new Set(input.imageDigests)).sort();
  const bundleDigest = canonicalChecksum({
    tenantId,
    releaseTag: input.releaseTag,
    helmChartVersion: input.helmChartVersion,
    airGappedRegistry: input.airGappedRegistry,
    imageDigests: sortedDigests,
  });
  const manifestSignature = hmacSha256Hex(bundleDigest, signingSecret);
  return {
    bundleDigest,
    manifestSignature,
    imageCount: sortedDigests.length,
    slaMet: input.coldBootSeconds < 90,
  };
}

export function verifySovereignManifestSignature(
  bundleDigest: string,
  candidateSignature: string,
  signingSecret: string
): boolean {
  const expected = hmacSha256Hex(bundleDigest, signingSecret);
  return constantTimeEqualHex(expected, candidateSignature);
}

const ALLOWED_PLUGIN_CAPABILITIES = new Set<string>([
  "read:issues",
  "write:comments",
  "read:workflows",
  "emit:cloudevents",
  "kv:tenant",
]);

export function evaluateSandboxedPluginManifest(
  input: z.infer<typeof F32CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly grantedCapabilities: readonly string[];
  readonly deniedCapabilities: readonly string[];
  readonly sandboxApproved: boolean;
  readonly hookExecutionToken: string;
  readonly slaMet: boolean;
} {
  const uniqueCaps = Array.from(new Set(input.requestedCapabilities)).sort();
  const grantedCapabilities = uniqueCaps.filter((c) => ALLOWED_PLUGIN_CAPABILITIES.has(c));
  const deniedCapabilities = uniqueCaps.filter((c) => !ALLOWED_PLUGIN_CAPABILITIES.has(c));
  const sandboxApproved = deniedCapabilities.length === 0;
  const hookExecutionToken = hmacSha256Hex(
    `${tenantId}:${input.pluginId}:${input.hookEvent}:${grantedCapabilities.join(",")}`,
    signingSecret
  ).slice(0, 32);

  return {
    grantedCapabilities,
    deniedCapabilities,
    sandboxApproved,
    hookExecutionToken,
    slaMet: input.coldStartMs < 20,
  };
}

const RTL_LANG_PREFIXES = new Set(["ar", "he", "fa", "ur"]);

export function compileI18nRegionalPack(input: z.infer<typeof F33CreateSchema>): {
  readonly direction: "rtl" | "ltr";
  readonly messageCount: number;
  readonly bundleChecksum: string;
  readonly slaMet: boolean;
} {
  const primaryLang = input.locale.toLowerCase().split("-")[0] ?? "en";
  const direction: "rtl" | "ltr" = RTL_LANG_PREFIXES.has(primaryLang) ? "rtl" : "ltr";
  const sortedKeys = Object.keys(input.messages).sort();
  const normalizedMessages: Record<string, string> = {};
  for (const k of sortedKeys) {
    normalizedMessages[k] = input.messages[k]!;
  }
  const bundleChecksum = canonicalChecksum({
    locale: input.locale,
    direction,
    regionCompliance: input.regionCompliance,
    messages: normalizedMessages,
  });

  return {
    direction,
    messageCount: sortedKeys.length,
    bundleChecksum,
    slaMet: input.gzippedBytes < 15_360,
  };
}

export function reconcilePwaSyncCursor(
  input: z.infer<typeof F34CreateSchema>,
  tenantId: string
): {
  readonly nextSyncCursor: string;
  readonly pushSubscriptionHash: string | null;
  readonly offlineQueueDrained: boolean;
  readonly slaMet: boolean;
} {
  const nextSyncCursor = sha256Hex(
    `${tenantId}|${input.deviceId}|${input.lastSyncCursor}|${input.queuedMutations}`
  ).slice(0, 24);
  const pushSubscriptionHash = input.pushEndpoint ? sha256Hex(input.pushEndpoint) : null;
  return {
    nextSyncCursor,
    pushSubscriptionHash,
    offlineQueueDrained: input.queuedMutations === 0,
    slaMet: input.lighthousePwaScore >= 95,
  };
}

export function evaluateAutonomousAgentRun(input: z.infer<typeof F35CreateSchema>): {
  readonly boundedWithinSteps: boolean;
  readonly estimatedTokensUsed: number;
  readonly withinTokenBudget: boolean;
  readonly traceChecksum: string;
  readonly slaMet: boolean;
} {
  const boundedWithinSteps = input.executedSteps.length <= input.maxSteps;
  const estimatedTokensUsed = input.executedSteps.length * 1200;
  const withinTokenBudget = estimatedTokensUsed <= input.tokenBudget;
  const traceChecksum = canonicalChecksum({
    objective: input.objective,
    maxSteps: input.maxSteps,
    executedSteps: input.executedSteps,
  });
  return {
    boundedWithinSteps,
    estimatedTokensUsed,
    withinTokenBudget,
    traceChecksum,
    slaMet: input.spinUpMs < 1500,
  };
}

export interface Batch7CloudEvent {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildBatch7CloudEvent(params: {
  readonly id: string;
  readonly feature: Batch7FeatureKey;
  readonly tenantId: string;
  readonly recordId: string;
  readonly action: "created" | "updated" | "deleted";
  readonly data: Record<string, unknown>;
}): Batch7CloudEvent {
  const spec = BATCH7_FEATURES[params.feature];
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

export function buildBatch7SseStream(
  feature: Batch7FeatureKey,
  events: readonly Batch7CloudEvent[]
): Response {
  const encoder = new TextEncoder();
  const spec = BATCH7_FEATURES[feature];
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

export class Batch7ResilienceController {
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
