import { revision } from "../release-artifact";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch3FeatureKey } from "./repository";

export interface Batch3FeatureMeta {
  readonly key: Batch3FeatureKey;
  readonly featureId: string;
  readonly name: string;
  readonly eventType: string;
  readonly contract: string;
  readonly routePath: string;
  readonly aliasPath: string;
}

export const BATCH3_FEATURES: Readonly<Record<Batch3FeatureKey, Batch3FeatureMeta>> = {
  f11: {
    key: "f11",
    featureId: "R11-F11",
    name: "R07 Telemetry, Error & Usage Metering Hook",
    eventType: "com.kestrel.r11.r07_telemetry_error_usage_metering_hook.v1",
    contract: "contracts.telemetry.otel.v1",
    routePath: "/api/v2/r11/telemetry-slo",
    aliasPath: "/api/v2/agentic_human/r07-telemetry-error-usage-metering-hook",
  },
  f12: {
    key: "f12",
    featureId: "R11-F12",
    name: "Typed MCP Server & Tool-Schema Contract",
    eventType: "com.kestrel.r11.typed_mcp_server_tool_schema_contract.v1",
    contract: "contracts.mcp.gateway.v1",
    routePath: "/api/v2/r11/mcp-gateway",
    aliasPath: "/api/v2/agentic_human/typed-mcp-server-tool-schema-contract",
  },
  f13: {
    key: "f13",
    featureId: "R11-F13",
    name: "R03 CloudEvents & Durable Workflow Bridge",
    eventType: "com.kestrel.r11.r03_cloudevents_durable_workflow_bridge.v1",
    contract: "contracts.workflow.cloudevents.v1",
    routePath: "/api/v2/r11/cloudevents-bridge",
    aliasPath: "/api/v2/agentic_human/r03-cloudevents-durable-workflow-bridge",
  },
  f14: {
    key: "f14",
    featureId: "R11-F14",
    name: "R24 Hybrid Lexical-Vector Search Adapter",
    eventType: "com.kestrel.r11.r24_hybrid_lexical_vector_search_adapter.v1",
    contract: "contracts.search.hybrid.http.v1",
    routePath: "/api/v2/r11/hybrid-search",
    aliasPath: "/api/v2/agentic_human/r24-hybrid-lexical-vector-search-adapter",
  },
  f15: {
    key: "f15",
    featureId: "R11-F15",
    name: "Automated Contract, Load & Regression CI Suite",
    eventType: "com.kestrel.r11.automated_contract_load_regression_ci_suite.v1",
    contract: "internal.core.v1",
    routePath: "/api/v2/r11/ci-quality",
    aliasPath: "/api/v2/agentic_human/automated-contract-load-regression-ci-suite",
  },
};

export const F11CreateSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  traceId: z.string().regex(/^[a-zA-Z0-9_-]{4,128}$/),
  serviceName: z.string().regex(/^[a-zA-Z0-9_.-]{1,120}$/),
  latencyMs: z.number().min(0).max(600_000),
  sloLatencyThresholdMs: z.number().min(1).max(600_000).default(250),
  isError: z.boolean().default(false),
  costUsd: z.number().min(0).max(10_000).default(0),
  costAnomalyThresholdUsd: z.number().min(0.0001).max(10_000).default(1),
  headSampleRate: z.number().min(0).max(1).default(0.1),
  status: z.enum(["active", "sampled", "dropped", "alerting"]).default("active"),
}).strict();

export const F12CreateSchema = z.object({
  toolName: z.string().min(1).max(120),
  requiredParams: z.array(z.string().min(1).max(80)).max(30).default([]),
  params: z.record(z.string(), z.unknown()).default({}),
  capabilityToken: z.string().min(8).max(512).optional(),
  requiresHumanApproval: z.boolean().default(false),
  approvalDecision: z.enum(["pending_approval", "approved", "denied"]).default("pending_approval"),
  status: z.enum(["active", "pending_approval", "approved", "denied", "executed"]).default("pending_approval"),
});

export const F13CreateSchema = z.object({
  workflowId: z.string().min(1).max(128),
  eventType: z.string().min(3).max(200),
  eventData: z.record(z.string(), z.unknown()).default({}),
  partitionCount: z.number().int().min(1).max(256).default(16),
  retryAttempt: z.number().int().min(0).max(10).default(0),
  status: z.enum(["active", "enqueued", "delivered", "retrying"]).default("enqueued"),
});

export const HybridDocSchema = z.object({
  id: z.string().min(1).max(128),
  text: z.string().min(1).max(4000),
  vector: z.array(z.number()).min(1).max(64),
});

export const F14CreateSchema = z.object({
  queryText: z.string().min(1).max(1000),
  queryVector: z.array(z.number()).min(1).max(64),
  documents: z.array(HybridDocSchema).min(1).max(50),
  topK: z.number().int().min(1).max(50).default(10),
  status: z.enum(["active", "indexed", "completed"]).default("completed"),
});

const contract = z.record(z.string().regex(/^[a-zA-Z0-9_./:{}-]{1,120}$/), z.string().trim().min(1).max(128))
  .refine(x => Object.keys(x).length > 0 && Object.keys(x).length <= 500);
const httpStatus = z.number().int().min(100).max(599);
export const F15CreateSchema = z.object({
  schemaVersion: z.literal(1), revision,
  suiteName: z.string().trim().min(1).max(100),
  baselineSchema: contract,
  candidateSchema: contract,
  ci: z.object({
    revision,
    durationMs: z.number().min(1).max(86400000),
    timedOut: z.boolean(),
    tests: z.array(z.enum(["passed", "failed", "pending", "skipped", "todo", "disabled"])).min(1).max(50000),
    foreignReads: z.array(httpStatus).min(10).max(1000),
  }).strict(),
  load: z.object({
    revision, samples: z.array(z.object({
      ms: z.number().min(0).max(3600000),
      status: httpStatus.nullable(),
    }).strict()).min(20).max(10000),
  }).strict(),
}).strict();

export function evaluateQuality(data: z.infer<typeof F15CreateSchema>) {
  const { ci, load, revision, suiteName } = data;
  if (ci.revision !== revision || load.revision !== revision) return null;
  const drift = detectSchemaDrift(data.baselineSchema, data.candidateSchema);
  const sorted = load.samples.map(s => s.ms).sort((a, b) => a - b);
  const p95Ms = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  const errors = load.samples.filter(s => s.status === null || s.status < 200 || s.status >= 400).length;
  const timeout = ci.timedOut || load.samples.some(s => s.status === null || s.status === 408 || s.status === 504);
  const idorCasesBlocked = ci.foreignReads.filter(s => [401, 403, 404].includes(s)).length;
  const passed = ci.tests.filter(s => s === "passed").length;
  const reasons = [
    ...(drift.breakingChanges.length ? ["contract"] : []),
    ...(idorCasesBlocked !== ci.foreignReads.length ? ["workspace isolation"] : []),
    ...(ci.tests.length !== passed ? ["tests"] : []),
    ...(ci.durationMs >= 480000 ? ["duration"] : []),
    ...(p95Ms > 250 ? ["p95"] : []),
    ...(errors * 100 > sorted.length ? ["error rate"] : []),
    ...(timeout ? ["timeout"] : []),
  ];
  return { revision, suiteName, ...drift, reasons, idorCasesBlocked, idorCasesTested: ci.foreignReads.length,
    passed, tests: ci.tests.length, durationMs: ci.durationMs, p95Ms, errors, samples: sorted.length,
    errorRate: errors / sorted.length, timeout, gatePassed: reasons.length === 0, inputDigest: canonicalChecksum(data) };
}

export const Batch3PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum([
    "active",
    "sampled",
    "dropped",
    "alerting",
    "pending_approval",
    "approved",
    "denied",
    "executed",
    "enqueued",
    "delivered",
    "retrying",
    "indexed",
    "completed",
    "passed",
    "failed",
  ]),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch3DeleteSchema = z.object({
  id: z.string().min(1).max(128),
});

/**
 * R11-F11: Head + tail-based adaptive telemetry sampler.
 * Preserves 100% of error, high-latency, and cost-anomaly traces.
 */
export function evaluateAdaptiveTelemetrySample(input: {
  readonly traceId: string;
  readonly isError: boolean;
  readonly latencyMs: number;
  readonly sloLatencyThresholdMs: number;
  readonly costUsd: number;
  readonly costAnomalyThresholdUsd: number;
  readonly headSampleRate: number;
}): {
  readonly sampled: boolean;
  readonly reason: "tail_error" | "tail_latency" | "tail_cost_anomaly" | "head_sampled" | "head_dropped";
  readonly sloBreached: boolean;
} {
  const sloBreached = input.isError || input.latencyMs > input.sloLatencyThresholdMs;
  if (input.isError) {
    return { sampled: true, reason: "tail_error", sloBreached: true };
  }
  if (input.latencyMs > input.sloLatencyThresholdMs) {
    return { sampled: true, reason: "tail_latency", sloBreached: true };
  }
  if (input.costUsd > input.costAnomalyThresholdUsd) {
    return { sampled: true, reason: "tail_cost_anomaly", sloBreached };
  }
  const hashHex = sha256Hex(input.traceId);
  const bucket = parseInt(hashHex.slice(0, 8), 16) / 0x100000000;
  const sampled = bucket < input.headSampleRate;
  return {
    sampled,
    reason: sampled ? "head_sampled" : "head_dropped",
    sloBreached,
  };
}

/**
 * R11-F12: Strict MCP parameter validation + HMAC capability token check.
 */
export function signMcpCapabilityToken(
  tenantId: string,
  toolName: string,
  signingSecret: string
): string {
  return hmacSha256Hex(`mcp:${tenantId}:${toolName}`, signingSecret);
}

export function verifyMcpCapabilityToken(
  tenantId: string,
  toolName: string,
  token: string,
  signingSecret: string
): boolean {
  const expected = signMcpCapabilityToken(tenantId, toolName, signingSecret);
  return constantTimeEqualHex(token, expected);
}

export function validateMcpToolParams(
  requiredParams: readonly string[],
  params: Record<string, unknown>
): { readonly ok: boolean; readonly missing: readonly string[] } {
  const missing = requiredParams.filter((key) => !(key in params) || params[key] === undefined);
  return { ok: missing.length === 0, missing };
}

/**
 * R11-F13: Deterministic outbox partition routing + HMAC webhook delivery proof.
 */
export function computeOutboxPartition(
  tenantId: string,
  workflowId: string,
  partitionCount: number
): number {
  const digest = sha256Hex(`${tenantId}:${workflowId}`);
  const num = parseInt(digest.slice(0, 8), 16);
  return num % Math.max(1, partitionCount);
}

export function signWorkflowOutboxPayload(
  tenantId: string,
  eventId: string,
  eventType: string,
  signingSecret: string
): string {
  return hmacSha256Hex(`${tenantId}:${eventId}:${eventType}`, signingSecret);
}

/**
 * R11-F14: Hybrid BM25 lexical + cosine vector similarity fused with RRF.
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function computeHybridSearchRrf(input: {
  readonly queryText: string;
  readonly queryVector: readonly number[];
  readonly documents: readonly {
    readonly id: string;
    readonly text: string;
    readonly vector: readonly number[];
  }[];
  readonly topK: number;
  readonly rrfK?: number;
}): readonly {
  readonly id: string;
  readonly lexicalScore: number;
  readonly vectorScore: number;
  readonly rrfScore: number;
}[] {
  const k = input.rrfK ?? 60;
  const queryTerms = Array.from(new Set(tokenize(input.queryText)));

  const lexicalScored = input.documents
    .map((doc) => {
      const tokens = tokenize(doc.text);
      const docLen = Math.max(1, tokens.length);
      let bm25 = 0;
      for (const term of queryTerms) {
        const tf = tokens.filter((t) => t === term).length;
        if (tf > 0) {
          bm25 += (tf * (1.2 + 1)) / (tf + 1.2 * (0.25 + 0.75 * (docLen / 10)));
        }
      }
      return { id: doc.id, score: Math.round(bm25 * 10000) / 10000 };
    })
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id)));

  const vectorScored = input.documents
    .map((doc) => ({
      id: doc.id,
      score: Math.round(cosineSimilarity(input.queryVector, doc.vector) * 10000) / 10000,
    }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id)));

  const lexMap = new Map(lexicalScored.map((d) => [d.id, d.score]));
  const vecMap = new Map(vectorScored.map((d) => [d.id, d.score]));
  const rrfMap = new Map<string, number>();

  lexicalScored.forEach((d, idx) => {
    rrfMap.set(d.id, (rrfMap.get(d.id) ?? 0) + 1 / (k + idx + 1));
  });
  vectorScored.forEach((d, idx) => {
    rrfMap.set(d.id, (rrfMap.get(d.id) ?? 0) + 1 / (k + idx + 1));
  });

  return Array.from(rrfMap.entries())
    .map(([id, score]) => ({
      id,
      lexicalScore: lexMap.get(id) ?? 0,
      vectorScore: vecMap.get(id) ?? 0,
      rrfScore: Math.round(score * 1_000_000) / 1_000_000,
    }))
    .sort((a, b) => (b.rrfScore !== a.rrfScore ? b.rrfScore - a.rrfScore : a.id.localeCompare(b.id)))
    .slice(0, input.topK);
}

/**
 * R11-F15: OpenAPI/Pact schema drift detector & IDOR fuzz matrix verdict.
 */
export function detectSchemaDrift(
  baseline: Record<string, string>,
  candidate: Record<string, string>
): {
  readonly breakingChanges: readonly string[];
  readonly additiveChanges: readonly string[];
  readonly hasDrift: boolean;
} {
  const breakingChanges: string[] = [];
  const additiveChanges: string[] = [];

  for (const [field, baseType] of Object.entries(baseline)) {
    if (!Object.hasOwn(candidate, field)) {
      breakingChanges.push(`removed:${field}`);
    } else if (candidate[field] !== baseType) {
      breakingChanges.push(`type_changed:${field}:${baseType}->${candidate[field]}`);
    }
  }
  for (const [field, candType] of Object.entries(candidate)) {
    if (!Object.hasOwn(baseline, field)) {
      additiveChanges.push(`added:${field}:${candType}`);
    }
  }

  return {
    breakingChanges,
    additiveChanges,
    hasDrift: breakingChanges.length > 0 || additiveChanges.length > 0,
  };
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

export function buildBatch3CloudEvent(
  feature: Batch3FeatureKey,
  tenantId: string,
  recordId: string,
  data: Record<string, unknown>
): CloudEventEnvelope {
  const meta = BATCH3_FEATURES[feature];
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

export function buildBatch3SseStream(
  feature: Batch3FeatureKey,
  tenantId: string,
  records: readonly Record<string, unknown>[]
): Response {
  const meta = BATCH3_FEATURES[feature];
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

export class Batch3ResilienceController {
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
