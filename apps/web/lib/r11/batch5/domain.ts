import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canonicalChecksum, hmacSha256Hex, sha256Hex } from "../crypto";
import type { Batch5FeatureKey } from "./repository";

export interface Batch5FeatureMeta {
  readonly key: Batch5FeatureKey;
  readonly featureId: string;
  readonly name: string;
  readonly eventType: string;
  readonly contract: string;
  readonly routePath: string;
  readonly aliasPath: string;
}

export const BATCH5_FEATURES: Readonly<Record<Batch5FeatureKey, Batch5FeatureMeta>> = {
  f21: {
    key: "f21",
    featureId: "R11-F21",
    name: "Edge Caching, Streaming & Latency Optimization",
    eventType: "com.kestrel.r11.edge_caching_streaming_latency_optimization.v1",
    contract: "internal.core.v1",
    routePath: "/api/v2/r11/edge-perf",
    aliasPath: "/api/v2/agentic_human/edge-caching-streaming-latency-optimization",
  },
  f22: {
    key: "f22",
    featureId: "R11-F22",
    name: "R11 CRDT Multiplayer Co-Editing & Presence",
    eventType: "com.kestrel.r11.r11_crdt_multiplayer_co_editing_presence.v1",
    contract: "contracts.collab.yjs.ws.v1",
    routePath: "/api/v2/r11/crdt-multiplayer",
    aliasPath: "/api/v2/agentic_human/r11-crdt-multiplayer-co-editing-presence",
  },
  f23: {
    key: "f23",
    featureId: "R11-F23",
    name: "R37 Embedded Analytics & Executive Dashboards",
    eventType: "com.kestrel.r11.r37_embedded_analytics_executive_dashboards.v1",
    contract: "contracts.bi.embed.jwt.v1",
    routePath: "/api/v2/r11/bi-embed",
    aliasPath: "/api/v2/agentic_human/r37-embedded-analytics-executive-dashboards",
  },
  f24: {
    key: "f24",
    featureId: "R11-F24",
    name: "R01 Deterministic PDF & Branded Report Export",
    eventType: "com.kestrel.r11.r01_deterministic_pdf_branded_report_export.v1",
    contract: "contracts.pdf.render.http.v1",
    routePath: "/api/v2/r11/pdf-export",
    aliasPath: "/api/v2/agentic_human/r01-deterministic-pdf-branded-report-export",
  },
  f25: {
    key: "f25",
    featureId: "R11-F25",
    name: "R16 Feature Flags & Controlled Rollout SDK",
    eventType: "com.kestrel.r11.r16_feature_flags_controlled_rollout_sdk.v1",
    contract: "contracts.telemetry.otel.v1",
    routePath: "/api/v2/r11/feature-flags",
    aliasPath: "/api/v2/agentic_human/r16-feature-flags-controlled-rollout-sdk",
  },
};

export const F21CreateSchema = z.strictObject({
  benchmarkName: z.string().min(1).max(160),
  p95BaselineMs: z.number().min(1).max(60_000),
  p95OptimizedMs: z.number().min(0.1).max(60_000),
  cacheHits: z.number().int().min(0).max(100_000_000).default(0),
  cacheMisses: z.number().int().min(0).max(100_000_000).default(0),
  status: z.enum(["active", "target_met", "needs_tuning"]).default("active"),
});

export const EdgePatchSchema = z.strictObject({
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  status: z.enum(["active", "disabled"]),
  payloadPatch: z.strictObject({}).default({}),
});

export const EdgeDeleteSchema = z.strictObject({
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
});

export const F22CreateSchema = z.object({
  documentId: z.string().min(1).max(160),
  localClock: z.record(z.string(), z.number().int().min(0)),
  remoteClock: z.record(z.string(), z.number().int().min(0)),
  activeEditors: z.number().int().min(1).max(1000).default(1),
  status: z.enum(["active", "synced", "degraded"]).default("synced"),
});

export const F23CreateSchema = z.object({
  dashboardId: z.string().min(1).max(160),
  viewerScope: z.enum(["executive", "team", "readonly"]).default("executive"),
  ttlSeconds: z.number().int().min(60).max(3600).default(900),
  scheduleCron: z.string().min(5).max(80).optional(),
  status: z.enum(["active", "minted", "expired"]).default("minted"),
});

export const F24CreateSchema = z.object({
  reportTitle: z.string().min(1).max(200),
  brandName: z.string().min(1).max(120).default("Kestrel R11"),
  sections: z
    .array(
      z.object({
        heading: z.string().min(1).max(160),
        body: z.string().min(1).max(4000),
      })
    )
    .min(1)
    .max(25),
  status: z.enum(["active", "queued", "rendered"]).default("rendered"),
});

export const F25CreateSchema = z.strictObject({
  algorithm: z.enum(["sha256", "murmur3"]).default("sha256"),
  flagKey: z.string().min(1).max(120),
  subjectKey: z.string().min(1).max(160),
  rolloutPercent: z.number().int().min(0).max(100).default(50),
  variants: z.array(z.string().min(1).max(64)).min(2).max(10).refine(values => new Set(values).size === values.length).default(["control", "treatment"]),
  status: z.enum(["active", "assigned", "disabled"]).default("assigned"),
});

export const Batch5PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum([
    "active",
    "target_met",
    "needs_tuning",
    "synced",
    "degraded",
    "minted",
    "expired",
    "queued",
    "rendered",
    "assigned",
    "disabled",
  ]),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch5DeleteSchema = z.object({
  id: z.string().min(1).max(128),
});

/**
 * R11-F21: Latency reduction & cache hit-ratio calculator (SLA: >= 40% P95 reduction).
 */
export function evaluateEdgePerfBenchmark(input: {
  readonly p95BaselineMs: number;
  readonly p95OptimizedMs: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
}): {
  readonly reductionPercent: number;
  readonly cacheHitRatio: number;
  readonly targetMet: boolean;
} {
  const reductionPercent =
    Math.round(((input.p95BaselineMs - input.p95OptimizedMs) / input.p95BaselineMs) * 10000) / 100;
  const total = input.cacheHits + input.cacheMisses;
  const cacheHitRatio = total > 0 ? Math.round((input.cacheHits / total) * 10000) / 100 : 0;
  return {
    reductionPercent,
    cacheHitRatio,
    targetMet: reductionPercent >= 40,
  };
}

/**
 * R11-F22: Element-wise monotonic CRDT state-vector merge + SHA-256 snapshot digest.
 */
export function mergeCrdtStateVectors(
  localClock: Readonly<Record<string, number>>,
  remoteClock: Readonly<Record<string, number>>
): {
  readonly mergedClock: Record<string, number>;
  readonly snapshotDigest: string;
} {
  const mergedClock: Record<string, number> = { ...localClock };
  for (const [nodeId, seq] of Object.entries(remoteClock)) {
    mergedClock[nodeId] = Math.max(mergedClock[nodeId] ?? 0, seq);
  }
  return {
    mergedClock,
    snapshotDigest: canonicalChecksum(mergedClock),
  };
}

/**
 * R11-F23: Short-lived HMAC-SHA256 signed BI embed token (HS256 compact JWS format).
 */
export function mintSignedBiEmbedToken(
  input: {
    readonly tenantId: string;
    readonly dashboardId: string;
    readonly viewerScope: string;
    readonly ttlSeconds: number;
  },
  signingSecret: string
): {
  readonly token: string;
  readonly expiresAtIso: string;
  readonly tokenFingerprint: string;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + input.ttlSeconds;
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" }), "utf8").toString(
    "base64url"
  );
  const payloadB64 = Buffer.from(
    JSON.stringify({
      tid: input.tenantId,
      did: input.dashboardId,
      scope: input.viewerScope,
      iat: nowSec,
      exp: expSec,
    }),
    "utf8"
  ).toString("base64url");
  const sig = hmacSha256Hex(`${headerB64}.${payloadB64}`, signingSecret);
  const token = `${headerB64}.${payloadB64}.${sig}`;
  return {
    token,
    expiresAtIso: new Date(expSec * 1000).toISOString(),
    tokenFingerprint: sha256Hex(token).slice(0, 16),
  };
}

/**
 * R11-F24: Deterministic HTML-escaped report AST serializer + SHA-256 render digest.
 */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderDeterministicReportAst(input: {
  readonly reportTitle: string;
  readonly brandName: string;
  readonly sections: readonly { readonly heading: string; readonly body: string }[];
}): {
  readonly htmlMarkup: string;
  readonly renderDigest: string;
  readonly sectionCount: number;
} {
  const bodyHtml = input.sections
    .map(
      (s) =>
        `<section><h2>${escapeHtml(s.heading)}</h2><p>${escapeHtml(s.body)}</p></section>`
    )
    .join("");
  const htmlMarkup = `<!doctype html><html><head><title>${escapeHtml(input.reportTitle)}</title></head><body><header><span>${escapeHtml(input.brandName)}</span><h1>${escapeHtml(input.reportTitle)}</h1></header><main>${bodyHtml}</main></body></html>`;
  return {
    htmlMarkup,
    renderDigest: sha256Hex(htmlMarkup),
    sectionCount: input.sections.length,
  };
}

/**
 * R11-F25: Deterministic SHA-256 sticky feature-flag bucketing.
 */
export function evaluateFeatureFlagBucket(input: {
  readonly tenantId: string;
  readonly flagKey: string;
  readonly subjectKey: string;
  readonly rolloutPercent: number;
  readonly variants: readonly string[];
}): {
  readonly bucket: number;
  readonly enabled: boolean;
  readonly assignedVariant: string;
} {
  const digest = sha256Hex(`${input.tenantId}:${input.flagKey}:${input.subjectKey}`);
  const bucket = parseInt(digest.slice(0, 8), 16) % 100;
  const enabled = bucket < input.rolloutPercent;
  const variantIdx = parseInt(digest.slice(8, 16), 16) % input.variants.length;
  const assignedVariant = enabled
    ? (input.variants[variantIdx] ?? input.variants[0] ?? "control")
    : (input.variants[0] ?? "control");
  return { bucket, enabled, assignedVariant };
}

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

export function buildBatch5CloudEvent(
  feature: Batch5FeatureKey,
  tenantId: string,
  recordId: string,
  data: Record<string, unknown>
): CloudEventEnvelope {
  const meta = BATCH5_FEATURES[feature];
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

export function buildBatch5SseStream(
  feature: Batch5FeatureKey,
  tenantId: string,
  records: readonly Record<string, unknown>[]
): Response {
  const meta = BATCH5_FEATURES[feature];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `event: connected\ndata: ${JSON.stringify({
            featureId: meta.featureId,
            tenantId,
            count: records.length,
          })}\n\n`
        )
      );
      for (const rec of records) {
        controller.enqueue(encoder.encode(`event: record\ndata: ${JSON.stringify(rec)}\n\n`));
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

export class Batch5ResilienceController {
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
