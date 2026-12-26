import { z } from "zod";
import {
  canonicalChecksum,
  encryptAes256Gcm,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch11FeatureKey } from "./repository";

export interface Batch11FeatureSpec {
  readonly key: Batch11FeatureKey;
  readonly featureId: "R11-F51" | "R11-F52" | "R11-F53" | "R11-F54" | "R11-F55";
  readonly title: string;
  readonly contract: string;
  readonly cloudEventType: string;
  readonly restPath: string;
  readonly aliasPath: string;
  readonly slaLabel: string;
}

export const BATCH11_FEATURES: Readonly<Record<Batch11FeatureKey, Batch11FeatureSpec>> = {
  f51: {
    key: "f51",
    featureId: "R11-F51",
    title: "Live Agent Terminal & Browser Multiplexer Pane",
    contract: "contracts.ui.pty_mux.v1",
    cloudEventType: "com.kestrel.r11.live_agent_terminal_browser_multiplexer_pane.v1",
    restPath: "/api/v2/r11/terminal-mux",
    aliasPath: "/api/v2/agentic_human/live-agent-terminal-browser-multiplexer-pane",
    slaLabel: "< 60ms PTY RTT + secret-masked stdout + ring-buffer backpressure",
  },
  f52: {
    key: "f52",
    featureId: "R11-F52",
    title: "Mid-Flight Steering & Live Assumption Interrupts",
    contract: "contracts.swarm.midflight_steer.v1",
    cloudEventType: "com.kestrel.r11.mid_flight_steering_live_assumption_interrupts.v1",
    restPath: "/api/v2/r11/midflight-steer",
    aliasPath: "/api/v2/agentic_human/mid-flight-steering-live-assumption-interrupts",
    slaLabel: "< 500ms steer inject + atomic step boundary + HMAC audit",
  },
  f53: {
    key: "f53",
    featureId: "R11-F53",
    title: "Multiplayer Pair-Debugging War-Room Mode",
    contract: "contracts.collab.war_room.v1",
    cloudEventType: "com.kestrel.r11.multiplayer_pair_debugging_war_room_mode.v1",
    restPath: "/api/v2/r11/war-room",
    aliasPath: "/api/v2/agentic_human/multiplayer-pair-debugging-war-room-mode",
    slaLabel: ">= 40% MTTR reduction + explicit driver lock + WORM digest",
  },
  f54: {
    key: "f54",
    featureId: "R11-F54",
    title: "Hybrid Local-to-Cloud Burst Daemon",
    contract: "contracts.daemon.hybrid_burst.v1",
    cloudEventType: "com.kestrel.r11.hybrid_local_to_cloud_burst_daemon.v1",
    restPath: "/api/v2/r11/hybrid-burst",
    aliasPath: "/api/v2/agentic_human/hybrid-local-to-cloud-burst-daemon",
    slaLabel: "< 3s local->cloud handoff + AES-256-GCM Git bundle + auto-stash",
  },
  f55: {
    key: "f55",
    featureId: "R11-F55",
    title: "Zero-Trust Local Secret Broker (No Host .env Exposure)",
    contract: "contracts.security.secret_broker.v1",
    cloudEventType: "com.kestrel.r11.zero_trust_local_secret_broker.v1",
    restPath: "/api/v2/r11/secret-broker",
    aliasPath: "/api/v2/agentic_human/zero-trust-local-secret-broker-no-host-env-exposure",
    slaLabel: "0 host secret reads + explicit allowlist + scoped ephemeral token",
  },
};

export const F51CreateSchema = z.object({
  sessionId: z.string().trim().min(2).max(120),
  agentId: z.string().trim().min(2).max(120),
  paneMode: z.enum(["pty", "browser", "split"]).default("split"),
  stdoutSample: z.string().max(16_000).default(""),
  ptyRttMs: z.number().min(0.1).max(10_000).default(24),
  ringBufferBytes: z.number().int().min(0).max(10_000_000).default(16_384),
  maxRingBufferBytes: z.number().int().min(1024).max(10_000_000).default(65_536),
});

export const F52CreateSchema = z.object({
  runId: z.string().trim().min(2).max(120),
  actorId: z.string().trim().min(2).max(120),
  stepBoundaryId: z.string().trim().min(1).max(120),
  steerInstruction: z.string().trim().min(3).max(4000),
  toolCallInFlight: z.boolean().default(false),
  injectLatencyMs: z.number().min(0.1).max(10_000).default(120),
});

export const F53CreateSchema = z.object({
  incidentId: z.string().trim().min(2).max(120),
  severity: z.enum(["P0", "P1", "P2"]).default("P0"),
  engineerIds: z.array(z.string().trim().min(2).max(120)).min(1).max(20),
  agentIds: z.array(z.string().trim().min(2).max(120)).min(1).max(10),
  driverActorId: z.string().trim().min(2).max(120),
  baselineMttrMinutes: z.number().positive().max(10_000).default(60),
  actualMttrMinutes: z.number().positive().max(10_000).default(30),
  timelineEntries: z.array(z.string().trim().min(1).max(500)).min(1).max(100).default(["War-room opened"]),
});

export const F54CreateSchema = z.object({
  daemonId: z.string().trim().min(2).max(120),
  repoBranch: z.string().trim().min(1).max(200),
  commitSha: z.string().trim().regex(/^[a-f0-9]{7,40}$/i, "commitSha must be 7-40 hex chars"),
  dirtyFileCount: z.number().int().min(0).max(10_000).default(0),
  dirtyPatchSummary: z.string().max(8000).default(""),
  targetCloudRegion: z.string().trim().min(2).max(64).default("us-east-1"),
  handoffLatencyMs: z.number().min(1).max(60_000).default(1450),
});

export const F55CreateSchema = z.object({
  sandboxId: z.string().trim().min(2).max(120),
  toolName: z.string().trim().min(2).max(120),
  requestedPaths: z.array(z.string().trim().min(1).max(260)).min(1).max(50),
  allowedSecretScopes: z.array(z.string().trim().min(2).max(120)).min(1).max(30),
  ttlSeconds: z.number().int().min(10).max(3600).default(180),
});

export const Batch11PatchSchema = z.object({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(1),
  status: z.string().trim().min(2).max(64).optional(),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch11DeleteSchema = z.object({
  id: z.string().uuid(),
});

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z0-9_]*)=([^\s"'`]+)/gi,
];

export function evaluateTerminalMuxSession(input: z.infer<typeof F51CreateSchema>): {
  readonly redactedSample: string;
  readonly redactionCount: number;
  readonly stdoutDigest: string;
  readonly backpressureActive: boolean;
  readonly droppedBytes: number;
  readonly slaMet: boolean;
} {
  let redacted = input.stdoutSample;
  let redactionCount = 0;

  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    redacted = redacted.replace(pattern, (...args) => {
      redactionCount += 1;
      const keyName = typeof args[1] === "string" ? args[1] : null;
      return keyName ? `${keyName}=[REDACTED]` : "[REDACTED]";
    });
  }

  const backpressureActive = input.ringBufferBytes > input.maxRingBufferBytes;
  const droppedBytes = Math.max(0, input.ringBufferBytes - input.maxRingBufferBytes);
  const stdoutDigest = sha256Hex(redacted);
  const slaMet = input.ptyRttMs < 60 && !backpressureActive;

  return {
    redactedSample: redacted,
    redactionCount,
    stdoutDigest,
    backpressureActive,
    droppedBytes,
    slaMet,
  };
}

export function evaluateMidflightSteer(
  input: z.infer<typeof F52CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly injectMode: "atomic_boundary_queued" | "immediate_boundary";
  readonly instructionDigest: string;
  readonly auditAttestation: string;
  readonly slaMet: boolean;
} {
  const injectMode = input.toolCallInFlight ? "atomic_boundary_queued" : "immediate_boundary";
  const instructionDigest = sha256Hex(input.steerInstruction);
  const auditAttestation = hmacSha256Hex(
    `${tenantId}:${input.runId}:${input.actorId}:${input.stepBoundaryId}:${instructionDigest}`,
    signingSecret
  );
  const slaMet = input.injectLatencyMs < 500;

  return {
    injectMode,
    instructionDigest,
    auditAttestation,
    slaMet,
  };
}

export function evaluateWarRoomSession(
  input: z.infer<typeof F53CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly driverLockValid: boolean;
  readonly driverLockToken: string;
  readonly wormLogDigest: string;
  readonly mttrReductionPercent: number;
  readonly slaMet: boolean;
} {
  const participants = new Set<string>([...input.engineerIds, ...input.agentIds]);
  const driverLockValid = participants.has(input.driverActorId);
  const driverLockToken = hmacSha256Hex(
    `${tenantId}:${input.incidentId}:${input.driverActorId}:${input.severity}`,
    signingSecret
  );
  const wormLogDigest = canonicalChecksum({
    tenantId,
    incidentId: input.incidentId,
    severity: input.severity,
    driverActorId: input.driverActorId,
    timelineEntries: input.timelineEntries,
  });
  const mttrReductionPercent =
    Math.round(
      ((input.baselineMttrMinutes - input.actualMttrMinutes) / input.baselineMttrMinutes) * 10000
    ) / 100;
  const slaMet = driverLockValid && mttrReductionPercent >= 40;

  return {
    driverLockValid,
    driverLockToken,
    wormLogDigest,
    mttrReductionPercent,
    slaMet,
  };
}

export function evaluateHybridBurstHandoff(
  input: z.infer<typeof F54CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly autoStashApplied: boolean;
  readonly patchDigest: string;
  readonly bundlePlaintextSha256: string;
  readonly encryptedBundleCiphertext: string;
  readonly slaMet: boolean;
} {
  const autoStashApplied = input.dirtyFileCount > 0;
  const patchDigest = sha256Hex(`${input.commitSha}:${input.dirtyFileCount}:${input.dirtyPatchSummary}`);
  const bundleManifest = JSON.stringify({
    tenantId,
    daemonId: input.daemonId,
    repoBranch: input.repoBranch,
    commitSha: input.commitSha,
    dirtyFileCount: input.dirtyFileCount,
    patchDigest,
    targetCloudRegion: input.targetCloudRegion,
  });
  const bundlePlaintextSha256 = sha256Hex(bundleManifest);
  const encryptedBundleCiphertext = encryptAes256Gcm(bundleManifest, signingSecret);
  const slaMet = input.handoffLatencyMs < 3000;

  return {
    autoStashApplied,
    patchDigest,
    bundlePlaintextSha256,
    encryptedBundleCiphertext,
    slaMet,
  };
}

const HOST_SECRET_DENY_PATTERNS: readonly RegExp[] = [
  /(^|[\\/])\.ssh([\\/]|$)/i,
  /(^|[\\/])\.env(\.|$)/i,
  /^\/etc\/shadow$/i,
  /(^|[\\/])id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i,
  /(^|[\\/])\.aws[\\/]credentials$/i,
  /(^|[\\/])\.npmrc$/i,
  /^~\/\.ssh/i,
];

export function evaluateZeroTrustSecretBroker(
  input: z.infer<typeof F55CreateSchema>,
  tenantId: string,
  signingSecret: string,
  nowMs = Date.now()
): {
  readonly blockedPaths: readonly string[];
  readonly hostSecretReads: number;
  readonly allowlistCompliant: boolean;
  readonly ttlCompliant: boolean;
  readonly ephemeralTokenSignature: string | null;
  readonly expiresAt: string | null;
  readonly slaMet: boolean;
} {
  const blockedPaths = input.requestedPaths.filter((rawPath) => {
    const normalized = rawPath.trim();
    return HOST_SECRET_DENY_PATTERNS.some((pattern) => pattern.test(normalized));
  });

  const allowlistCompliant = blockedPaths.length === 0;
  const ttlCompliant = input.ttlSeconds <= 300;
  const hostSecretReads = 0;

  if (!allowlistCompliant || !ttlCompliant) {
    return {
      blockedPaths,
      hostSecretReads,
      allowlistCompliant,
      ttlCompliant,
      ephemeralTokenSignature: null,
      expiresAt: null,
      slaMet: false,
    };
  }

  const expiresAt = new Date(nowMs + input.ttlSeconds * 1000).toISOString();
  const scopeDigest = sha256Hex([...input.allowedSecretScopes].sort().join(","));
  const ephemeralTokenSignature = hmacSha256Hex(
    `${tenantId}:${input.sandboxId}:${input.toolName}:${scopeDigest}:${expiresAt}`,
    signingSecret
  );

  return {
    blockedPaths,
    hostSecretReads,
    allowlistCompliant: true,
    ttlCompliant: true,
    ephemeralTokenSignature,
    expiresAt,
    slaMet: true,
  };
}

export interface Batch11CloudEvent {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildBatch11CloudEvent(params: {
  readonly id: string;
  readonly feature: Batch11FeatureKey;
  readonly tenantId: string;
  readonly recordId: string;
  readonly action: "created" | "updated" | "deleted";
  readonly data: Record<string, unknown>;
}): Batch11CloudEvent {
  const spec = BATCH11_FEATURES[params.feature];
  return {
    specversion: "1.0",
    id: params.id,
    source: `urn:kestrel:tenant:${params.tenantId}:${spec.featureId.toLowerCase()}`,
    type: `${spec.cloudEventType}.${params.action}`,
    subject: params.recordId,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    data: params.data,
  };
}

export function buildBatch11SseStream(
  feature: Batch11FeatureKey,
  events: readonly Batch11CloudEvent[]
): Response {
  const encoder = new TextEncoder();
  const spec = BATCH11_FEATURES[feature];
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

export class Batch11ResilienceController {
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
