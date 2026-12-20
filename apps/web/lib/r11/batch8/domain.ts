import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch8FeatureKey } from "./repository";

export interface Batch8FeatureSpec {
  readonly key: Batch8FeatureKey;
  readonly featureId: "R11-F36" | "R11-F37" | "R11-F38" | "R11-F39" | "R11-F40";
  readonly title: string;
  readonly contract: string;
  readonly cloudEventType: string;
  readonly restPath: string;
  readonly aliasPath: string;
  readonly slaLabel: string;
}

export const BATCH8_FEATURES: Readonly<Record<Batch8FeatureKey, Batch8FeatureSpec>> = {
  f36: {
    key: "f36",
    featureId: "R11-F36",
    title: "Active-Active Multi-Region Geo-Replication",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.active_active_multi_region_geo_replication.v1",
    restPath: "/api/v2/r11/geo-replication",
    aliasPath: "/api/v2/agentic_human/active-active-multi-region-geo-replication",
    slaLabel: "< 80ms global P95 edge-to-region TTFB",
  },
  f37: {
    key: "f37",
    featureId: "R11-F37",
    title: "Cross-Org Federated Sharing & Data Marketplace",
    contract: "internal.core.v1",
    cloudEventType: "com.kestrel.r11.cross_org_federated_sharing_data_marketplace.v1",
    restPath: "/api/v2/r11/federation-links",
    aliasPath: "/api/v2/agentic_human/cross-org-federated-sharing-data-marketplace",
    slaLabel: "< 50ms capability negotiation",
  },
  f38: {
    key: "f38",
    featureId: "R11-F38",
    title: "Standalone Web Application",
    contract: "contracts.ui.webshell.npm.v1",
    cloudEventType: "com.kestrel.r11.standalone_web_application.v1",
    restPath: "/api/v2/r11/standalone-web",
    aliasPath: "/api/v2/agentic_human/standalone-web-application",
    slaLabel: "WCAG 2.2 AA + <2m onboarding",
  },
  f39: {
    key: "f39",
    featureId: "R11-F39",
    title: "Standalone Desktop Application",
    contract: "contracts.desktop.shell.v1",
    cloudEventType: "com.kestrel.r11.standalone_desktop_application.v1",
    restPath: "/api/v2/r11/standalone-desktop",
    aliasPath: "/api/v2/agentic_human/standalone-desktop-application",
    slaLabel: "Tauri 2 offline SQLCipher + signed updater",
  },
  f40: {
    key: "f40",
    featureId: "R11-F40",
    title: "Final Platform Integration",
    contract: "contracts.platform.kestrel.v1",
    cloudEventType: "com.kestrel.r11.final_platform_integration.v1",
    restPath: "/api/v2/r11/platform-integration",
    aliasPath: "/api/v2/agentic_human/final-platform-integration",
    slaLabel: "Wave 2 E2E + 100% L1 standalone guarantee",
  },
};

export const F36CreateSchema = z.object({
  homeRegion: z.enum(["us-east-1", "eu-central-1", "ap-south-1", "ap-northeast-1"]),
  replicaRegions: z
    .array(z.enum(["us-east-1", "eu-central-1", "ap-south-1", "ap-northeast-1"]))
    .min(1)
    .max(4),
  geoDnsPolicy: z.enum(["latency", "geoproximity", "weighted"]).default("latency"),
  p95TtfbMs: z.number().min(1).max(2000).default(44),
});

export const F37CreateSchema = z.object({
  partnerOrgId: z.string().trim().min(2).max(120),
  offeredCapabilities: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
  acceptedCapabilities: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
  negotiationMs: z.number().min(0).max(2000).default(19),
});

export const F38CreateSchema = z.object({
  appVersion: z.string().trim().min(3).max(40),
  enabledRoutes: z.array(z.string().trim().min(2).max(64)).min(1).max(20),
  wcagLevel: z.enum(["A", "AA", "AAA"]).default("AA"),
  commandPaletteEnabled: z.boolean().default(true),
  onboardingSeconds: z.number().min(5).max(600).default(75),
});

export const F39CreateSchema = z.object({
  targetOs: z.enum(["macos", "windows", "linux"]),
  appVersion: z.string().trim().min(3).max(40),
  sqliteCrdtRevision: z.number().int().min(1).default(1),
  keychainProvider: z.enum(["keychain", "credential-manager", "libsecret"]),
  airGappedEnabled: z.boolean().default(true),
});

export const F40CreateSchema = z.object({
  integrationWave: z.string().trim().min(2).max(40).default("Wave-2-Q8-28"),
  participatingRepos: z.array(z.string().trim().min(2).max(32)).min(1).max(12),
  standaloneVerified: z.boolean().default(true),
  e2eLatencyMs: z.number().min(1).max(10_000).default(320),
});

export const Batch8PatchSchema = z.object({
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.string().trim().min(1).max(64).optional(),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch8DeleteSchema = z.object({
  id: z.string().trim().min(1),
});

export function planGeoReplicationShard(
  input: z.infer<typeof F36CreateSchema>,
  tenantId: string
): {
  readonly activeRegions: readonly string[];
  readonly shardKey: string;
  readonly topologyDigest: string;
  readonly slaMet: boolean;
} {
  const regionSet = new Set<string>([input.homeRegion, ...input.replicaRegions]);
  const activeRegions = Array.from(regionSet as Set<string>).sort();
  const shardKey = `${input.homeRegion}:${sha256Hex(tenantId).slice(0, 12)}`;
  const topologyDigest = canonicalChecksum({
    tenantId,
    homeRegion: input.homeRegion,
    activeRegions,
    geoDnsPolicy: input.geoDnsPolicy,
  });
  return {
    activeRegions,
    shardKey,
    topologyDigest,
    slaMet: input.p95TtfbMs < 80,
  };
}

export function negotiateFederationHandshake(
  input: z.infer<typeof F37CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly negotiatedCapabilities: readonly string[];
  readonly handshakeToken: string;
  readonly slaMet: boolean;
} {
  const offeredSet = new Set<string>(input.offeredCapabilities);
  const negotiatedCapabilities = Array.from(
    new Set(input.acceptedCapabilities.filter((c) => offeredSet.has(c)))
  ).sort();
  const handshakeToken = hmacSha256Hex(
    `${tenantId}|${input.partnerOrgId}|${negotiatedCapabilities.join(",")}`,
    signingSecret
  );
  return {
    negotiatedCapabilities,
    handshakeToken,
    slaMet: input.negotiationMs < 50 && negotiatedCapabilities.length > 0,
  };
}

export function verifyFederationHandshakeToken(
  tenantId: string,
  partnerOrgId: string,
  negotiatedCapabilities: readonly string[],
  candidateToken: string,
  signingSecret: string
): boolean {
  const expected = hmacSha256Hex(
    `${tenantId}|${partnerOrgId}|${[...negotiatedCapabilities].sort().join(",")}`,
    signingSecret
  );
  return constantTimeEqualHex(expected, candidateToken);
}

const REQUIRED_STANDALONE_WEB_ROUTES = ["/workspace", "/tasks", "/docs/:id", "/agents", "/audit"];

export function evaluateStandaloneWebProfile(input: z.infer<typeof F38CreateSchema>): {
  readonly missingRoutes: readonly string[];
  readonly allCoreRoutesPresent: boolean;
  readonly accessibilityCompliant: boolean;
  readonly profileDigest: string;
  readonly slaMet: boolean;
} {
  const routeSet = new Set<string>(input.enabledRoutes);
  const missingRoutes = REQUIRED_STANDALONE_WEB_ROUTES.filter((r) => !routeSet.has(r));
  const allCoreRoutesPresent = missingRoutes.length === 0;
  const accessibilityCompliant = input.wcagLevel === "AA" || input.wcagLevel === "AAA";
  const profileDigest = canonicalChecksum({
    appVersion: input.appVersion,
    enabledRoutes: Array.from(routeSet as Set<string>).sort(),
    wcagLevel: input.wcagLevel,
    commandPaletteEnabled: input.commandPaletteEnabled,
  });
  return {
    missingRoutes,
    allCoreRoutesPresent,
    accessibilityCompliant,
    profileDigest,
    slaMet: allCoreRoutesPresent && accessibilityCompliant && input.onboardingSeconds < 120,
  };
}

export function signDesktopRuntimeManifest(
  input: z.infer<typeof F39CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly deltaCheckpointHash: string;
  readonly updaterSignature: string;
  readonly slaMet: boolean;
} {
  const deltaCheckpointHash = canonicalChecksum({
    tenantId,
    targetOs: input.targetOs,
    appVersion: input.appVersion,
    sqliteCrdtRevision: input.sqliteCrdtRevision,
    keychainProvider: input.keychainProvider,
    airGappedEnabled: input.airGappedEnabled,
  });
  const updaterSignature = hmacSha256Hex(deltaCheckpointHash, signingSecret);
  return {
    deltaCheckpointHash,
    updaterSignature,
    slaMet: input.airGappedEnabled && input.sqliteCrdtRevision >= 1,
  };
}

const REQUIRED_WAVE2_REPOS = ["R03", "R08", "R11", "R15", "R38", "R40"];

export function evaluatePlatformIntegrationWave(input: z.infer<typeof F40CreateSchema>): {
  readonly missingRepos: readonly string[];
  readonly allReposIntegrated: boolean;
  readonly integrationDigest: string;
  readonly slaMet: boolean;
} {
  const repoSet = new Set<string>(input.participatingRepos);
  const missingRepos = REQUIRED_WAVE2_REPOS.filter((r) => !repoSet.has(r));
  const allReposIntegrated = missingRepos.length === 0;
  const integrationDigest = canonicalChecksum({
    integrationWave: input.integrationWave,
    participatingRepos: Array.from(repoSet as Set<string>).sort(),
    standaloneVerified: input.standaloneVerified,
  });
  return {
    missingRepos,
    allReposIntegrated,
    integrationDigest,
    slaMet: allReposIntegrated && input.standaloneVerified,
  };
}

export interface Batch8CloudEvent {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildBatch8CloudEvent(params: {
  readonly id: string;
  readonly feature: Batch8FeatureKey;
  readonly tenantId: string;
  readonly recordId: string;
  readonly action: "created" | "updated" | "deleted";
  readonly data: Record<string, unknown>;
}): Batch8CloudEvent {
  const spec = BATCH8_FEATURES[params.feature];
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

export function buildBatch8SseStream(
  feature: Batch8FeatureKey,
  events: readonly Batch8CloudEvent[]
): Response {
  const encoder = new TextEncoder();
  const spec = BATCH8_FEATURES[feature];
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

export class Batch8ResilienceController {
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
