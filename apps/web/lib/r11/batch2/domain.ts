import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  canonicalChecksum,
  encryptAes256Gcm,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch2FeatureKey } from "./repository";

export interface Batch2FeatureMeta {
  readonly key: Batch2FeatureKey;
  readonly featureId: string;
  readonly name: string;
  readonly eventType: string;
  readonly contract: string;
  readonly routePath: string;
  readonly aliasPath: string;
}

export const BATCH2_FEATURES: Readonly<Record<Batch2FeatureKey, Batch2FeatureMeta>> = {
  f06: {
    key: "f06",
    featureId: "R11-F06",
    name: "Cross-Repo Context Handoff Bus",
    eventType: "com.kestrel.r11.cross_repo_context_handoff_bus.v1",
    contract: "contracts.collab.yjs.ws.v1+contracts.agent.task.grpc.v1",
    routePath: "/api/v2/r11/cross-repo-handoff",
    aliasPath: "/api/v2/agentic_human/cross-repo-context-handoff-bus",
  },
  f07: {
    key: "f07",
    featureId: "R11-F07",
    name: "Voice & Screen-Share Pair Mode",
    eventType: "com.kestrel.r11.voice_screen_share_pair_mode.v1",
    contract: "contracts.collab.yjs.ws.v1+contracts.agent.task.grpc.v1",
    routePath: "/api/v2/r11/voice-pair-mode",
    aliasPath: "/api/v2/agentic_human/voice-screen-share-pair-mode",
  },
  f08: {
    key: "f08",
    featureId: "R11-F08",
    name: "Enterprise Workspace Isolation",
    eventType: "com.kestrel.r11.enterprise_workspace_isolation.v1",
    contract: "contracts.collab.yjs.ws.v1+contracts.agent.task.grpc.v1",
    routePath: "/api/v2/r11/workspace-isolation",
    aliasPath: "/api/v2/agentic_human/enterprise-workspace-isolation",
  },
  f09: {
    key: "f09",
    featureId: "R11-F09",
    name: "R22 Authzed ReBAC & Tenant Isolation",
    eventType: "com.kestrel.r11.r22_authzed_rebac_tenant_isolation.v1",
    contract: "contracts.auth.rebac.grpc.v1",
    routePath: "/api/v2/r11/rebac-isolation",
    aliasPath: "/api/v2/agentic_human/r22-authzed-rebac-tenant-isolation",
  },
  f10: {
    key: "f10",
    featureId: "R11-F10",
    name: "R38 Unified AI Router & DLP Guardrails",
    eventType: "com.kestrel.r11.r38_unified_ai_router_dlp_guardrails.v1",
    contract: "contracts.ai.router.openai.v1",
    routePath: "/api/v2/r11/ai-router-dlp",
    aliasPath: "/api/v2/agentic_human/r38-unified-ai-router-dlp-guardrails",
  },
};

export const F06CreateSchema = z.object({
  sourceRepo: z.string().min(1).max(200),
  targetRepo: z.string().min(1).max(200),
  queryText: z.string().min(1).max(2000),
  rankedLists: z.array(z.array(z.string().min(1).max(128)).max(100)).min(1).max(10),
  preFilterBitmaps: z.array(z.array(z.string().min(1).max(128)).max(200)).max(10).default([]),
  memoryBudgetMb: z.number().int().min(16).max(512).default(128),
  status: z.enum(["active", "queued", "completed", "degraded"]).default("active"),
});

export const F07CreateSchema = z.object({
  sessionName: z.string().min(1).max(160),
  downstreamTarget: z.string().min(1).max(200),
  mediaMode: z.enum(["voice", "screen", "voice+screen"]).default("voice+screen"),
  rtcSessionToken: z.string().min(8).max(1024),
  retryAttempt: z.number().int().min(0).max(10).default(0),
  baseBackoffMs: z.number().int().min(50).max(10000).default(250),
  maxBackoffMs: z.number().int().min(250).max(60000).default(5000),
  status: z.enum(["active", "scheduled", "retrying", "completed"]).default("active"),
});

export const F08CreateSchema = z.object({
  isolateName: z.string().min(1).max(160),
  runtimeKind: z.enum(["v8", "wasm", "microvm"]).default("wasm"),
  abiVersion: z.enum(["v1", "v2"]).default("v2"),
  capabilities: z.array(z.string().min(1).max(80)).max(20),
  cpuQuotaMs: z.number().int().min(5).max(30000).default(1000),
  memoryLimitMb: z.number().int().min(16).max(2048).default(256),
  lifecycleStage: z.enum(["init", "execute", "teardown"]).default("execute"),
  status: z.enum(["active", "isolated", "suspended"]).default("isolated"),
});

export const RebacTupleSchema = z.object({
  subject: z.string().min(1).max(128),
  relation: z.string().min(1).max(64),
  object: z.string().min(1).max(128),
});

export const F09CreateSchema = z.object({
  subject: z.string().min(1).max(128),
  relation: z.string().min(1).max(64),
  object: z.string().min(1).max(128),
  tuples: z.array(RebacTupleSchema).min(1).max(100),
  outboxEventId: z.string().min(1).max(128).optional(),
  status: z.enum(["active", "verified", "blocked"]).default("active"),
});

export const ModelCandidateSchema = z.object({
  modelId: z.string().min(1).max(120),
  costPer1kTokensUsd: z.number().min(0).max(100),
  expectedLatencyMs: z.number().min(1).max(60000),
  qualityScore: z.number().min(0).max(1),
});

export const F10CreateSchema = z.object({
  promptText: z.string().min(1).max(8000),
  dlpMode: z.enum(["redact", "block"]).default("redact"),
  schemaVersion: z.literal(1),
  weights: z
    .object({
      cost: z.number().min(0).max(1).default(0.3),
      latency: z.number().min(0).max(1).default(0.3),
      quality: z.number().min(0).max(1).default(0.4),
    })
    .strict().refine((value) => value.cost + value.latency + value.quality > 0)
    .default({ cost: 0.3, latency: 0.3, quality: 0.4 }),
}).strict();

export const Batch2PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "queued", "completed", "degraded", "isolated", "suspended", "routed", "blocked", "verified", "scheduled", "retrying"]),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch2DeleteSchema = z.object({
  id: z.string().min(1).max(128),
});

/**
 * R11-F06: Reciprocal Rank Fusion (RRF) with R22 pre-filter bitmap intersection.
 */
export function computeReciprocalRankFusion(
  rankedLists: readonly (readonly string[])[],
  preFilterBitmaps: readonly (readonly string[])[] = [],
  k = 60
): {
  readonly ranked: readonly { readonly id: string; readonly score: number }[];
  readonly preFilterMatchedCount: number;
} {
  let allowedSet: Set<string> | null = null;
  for (const bitmap of preFilterBitmaps) {
    const current = new Set(bitmap);
    if (allowedSet === null) {
      allowedSet = current;
    } else {
      allowedSet = new Set(Array.from(allowedSet as Set<string>).filter((id: string) => current.has(id)));
    }
  }

  const scores = new Map<string, number>();
  for (const list of rankedLists) {
    for (let idx = 0; idx < list.length; idx += 1) {
      const docId = list[idx];
      if (!docId) continue;
      if (allowedSet !== null && !allowedSet.has(docId)) continue;
      const contrib = 1 / (k + idx + 1);
      scores.set(docId, (scores.get(docId) ?? 0) + contrib);
    }
  }

  const ranked = [...scores.entries()]
    .map(([id, score]) => ({ id, score: Math.round(score * 1_000_000) / 1_000_000 }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id)));

  return {
    ranked,
    preFilterMatchedCount: allowedSet ? allowedSet.size : ranked.length,
  };
}

/**
 * R11-F07: Deterministic exponential jitter backoff + encrypted WebRTC token envelope.
 */
export function computeDeterministicBackoffMs(
  attempt: number,
  baseMs: number,
  maxMs: number,
  seedKey: string
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  const digestHex = sha256Hex(`${seedKey}:${attempt}`);
  const jitterFraction = parseInt(digestHex.slice(0, 8), 16) / 0xffffffff;
  return Math.max(1, Math.round(exp * (0.5 + 0.5 * jitterFraction)));
}

export function sealVoiceSessionToken(token: string, signingSecret: string): {
  readonly encryptedToken: string;
  readonly tokenFingerprint: string;
} {
  return {
    encryptedToken: encryptAes256Gcm(token, signingSecret),
    tokenFingerprint: sha256Hex(token).slice(0, 16),
  };
}

/**
 * R11-F08: Capability-based isolate policy validator (fail-closed on forbidden host escapes).
 */
const FORBIDDEN_HOST_CAPABILITY_PREFIXES = [
  "host:fs:",
  "host:env:",
  "host:proc:",
  "host:net:raw",
  "kernel:",
] as const;

export function validateIsolateCapabilities(capabilities: readonly string[]): {
  readonly ok: boolean;
  readonly rejected: readonly string[];
} {
  const rejected = capabilities.filter((cap) =>
    FORBIDDEN_HOST_CAPABILITY_PREFIXES.some((prefix) => cap.toLowerCase().startsWith(prefix))
  );
  return {
    ok: rejected.length === 0,
    rejected,
  };
}

/**
 * R11-F09: Cycle-safe Zanzibar/Authzed ReBAC tuple evaluator + HMAC outbox proof.
 */
export interface RebacTuple {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

export function evaluateRebacAuthorization(
  subject: string,
  relation: string,
  object: string,
  tuples: readonly RebacTuple[]
): { readonly allowed: boolean; readonly hops: number } {
  const queue: { readonly node: string; readonly depth: number }[] = [
    { node: subject, depth: 0 },
  ];
  const visited = new Set<string>([subject]);

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth > 8) continue;

    for (const tuple of tuples) {
      if (tuple.subject !== current.node) continue;
      if (tuple.object === object && tuple.relation === relation) {
        return { allowed: true, hops: current.depth + 1 };
      }
      if (
        (tuple.relation === "member" || tuple.relation === "parent" || tuple.relation === "owner") &&
        !visited.has(tuple.object)
      ) {
        visited.add(tuple.object);
        queue.push({ node: tuple.object, depth: current.depth + 1 });
      }
    }
  }

  return { allowed: false, hops: 0 };
}

export function signRebacOutboxReplay(
  tenantId: string,
  outboxEventId: string,
  decision: boolean,
  signingSecret: string
): string {
  return hmacSha256Hex(`${tenantId}:${outboxEventId}:${decision ? "allow" : "deny"}`, signingSecret);
}

/**
 * R11-F10: Real DLP scanner/redactor + Pareto cost-latency-quality model router.
 */
export interface DlpFinding {
  readonly category: "email" | "ssn" | "api_key" | "bearer_token" | "credit_card";
  readonly matchHash: string;
}

const DLP_RULES: readonly { readonly category: DlpFinding["category"]; readonly regex: RegExp }[] = [
  { category: "api_key", regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{18,}|AKIA[0-9A-Z]{16})(?![A-Za-z0-9_])/g },
  { category: "bearer_token", regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi },
  { category: "ssn", regex: /\b\d{3}-\d{2}-\d{4}\b/g },
  { category: "credit_card", regex: /\b(?:\d[- ]?){12,18}\d\b/g },
  { category: "email", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
];

export function scanAndRedactDlp(input: string): {
  readonly redactedText: string;
  readonly findings: readonly DlpFinding[];
} {
  const findings: DlpFinding[] = [];
  let redacted = input;
  for (const rule of DLP_RULES) {
    redacted = redacted.replace(rule.regex, (match) => {
      findings.push({
        category: rule.category,
        matchHash: sha256Hex(match).slice(0, 12),
      });
      return `[REDACTED:${rule.category.toUpperCase()}]`;
    });
  }
  return { redactedText: redacted, findings };
}

export interface ModelCandidate {
  readonly modelId: string;
  readonly costPer1kTokensUsd: number;
  readonly expectedLatencyMs: number;
  readonly qualityScore: number;
}

export function selectParetoRoute(
  candidates: readonly ModelCandidate[],
  weights: { readonly cost: number; readonly latency: number; readonly quality: number }
): {
  readonly selected: ModelCandidate;
  readonly paretoFrontier: readonly string[];
  readonly utilityScore: number;
} {
  const frontier = candidates.filter(
    (a) =>
      !candidates.some(
        (b) =>
          b.modelId !== a.modelId &&
          b.costPer1kTokensUsd <= a.costPer1kTokensUsd &&
          b.expectedLatencyMs <= a.expectedLatencyMs &&
          b.qualityScore >= a.qualityScore &&
          (b.costPer1kTokensUsd < a.costPer1kTokensUsd ||
            b.expectedLatencyMs < a.expectedLatencyMs ||
            b.qualityScore > a.qualityScore)
      )
  );
  const pool = frontier.length > 0 ? frontier : candidates;

  const maxCost = Math.max(...pool.map((c) => c.costPer1kTokensUsd), 0.0001);
  const maxLatency = Math.max(...pool.map((c) => c.expectedLatencyMs), 1);

  let best = pool[0]!;
  let bestScore = -Infinity;
  for (const candidate of pool) {
    const normCost = 1 - candidate.costPer1kTokensUsd / maxCost;
    const normLatency = 1 - candidate.expectedLatencyMs / maxLatency;
    const score =
      weights.cost * normCost +
      weights.latency * normLatency +
      weights.quality * candidate.qualityScore;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return {
    selected: best,
    paretoFrontier: pool.map((c) => c.modelId),
    utilityScore: Math.round(bestScore * 10000) / 10000,
  };
}

/**
 * CloudEvents 1.0 envelope builder & SSE stream builder.
 */
export interface CloudEventEnvelope {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly subject: string;
  readonly data: Record<string, unknown>;
}

export function buildBatch2CloudEvent(
  feature: Batch2FeatureKey,
  tenantId: string,
  recordId: string,
  data: Record<string, unknown>
): CloudEventEnvelope {
  const meta = BATCH2_FEATURES[feature];
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: `urn:kestrel:r11:${meta.featureId.toLowerCase()}`,
    type: meta.eventType,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    subject: `${tenantId}/${recordId}`,
    data: {
      ...data,
      checksum: canonicalChecksum(data),
    },
  };
}

export function buildBatch2SseStream(
  feature: Batch2FeatureKey,
  tenantId: string,
  records: readonly Record<string, unknown>[]
): Response {
  const meta = BATCH2_FEATURES[feature];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const head = `event: connected\ndata: ${JSON.stringify({
        featureId: meta.featureId,
        tenantId,
        count: records.length,
      })}\n\n`;
      controller.enqueue(encoder.encode(head));
      for (const rec of records) {
        controller.enqueue(
          encoder.encode(`event: record\ndata: ${JSON.stringify(rec)}\n\n`)
        );
      }
      controller.enqueue(
        encoder.encode(`event: done\ndata: ${JSON.stringify({ status: "complete" })}\n\n`)
      );
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}

/**
 * Per-tenant token-bucket rate limiter + sliding-window circuit breaker (5 fails / 30s).
 */
export class Batch2ResilienceController {
  private readonly buckets = new Map<string, { tokens: number; lastRefillMs: number }>();
  private readonly failureWindows = new Map<string, number[]>();
  private readonly maxTokens: number;
  private readonly refillPerSec: number;
  private readonly breakerThreshold: number;
  private readonly breakerWindowMs: number;

  constructor(options?: {
    maxTokens?: number;
    refillPerSec?: number;
    breakerThreshold?: number;
    breakerWindowMs?: number;
  }) {
    this.maxTokens = options?.maxTokens ?? 60;
    this.refillPerSec = options?.refillPerSec ?? 2;
    this.breakerThreshold = options?.breakerThreshold ?? 5;
    this.breakerWindowMs = options?.breakerWindowMs ?? 30_000;
  }

  consumeRateLimit(tenantId: string, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(tenantId) ?? {
      tokens: this.maxTokens,
      lastRefillMs: nowMs,
    };
    const elapsedSec = Math.max(0, (nowMs - existing.lastRefillMs) / 1000);
    const refilled = Math.min(this.maxTokens, existing.tokens + elapsedSec * this.refillPerSec);
    if (refilled < 1) {
      this.buckets.set(tenantId, { tokens: refilled, lastRefillMs: nowMs });
      return false;
    }
    this.buckets.set(tenantId, { tokens: refilled - 1, lastRefillMs: nowMs });
    return true;
  }

  recordFailure(scopeKey: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.breakerWindowMs;
    const recent = (this.failureWindows.get(scopeKey) ?? []).filter((ts) => ts >= cutoff);
    recent.push(nowMs);
    this.failureWindows.set(scopeKey, recent);
    return recent.length >= this.breakerThreshold;
  }

  isDegraded(scopeKey: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.breakerWindowMs;
    const recent = (this.failureWindows.get(scopeKey) ?? []).filter((ts) => ts >= cutoff);
    this.failureWindows.set(scopeKey, recent);
    return recent.length >= this.breakerThreshold;
  }
}
