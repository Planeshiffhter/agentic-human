import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch6FeatureKey } from "./repository";

export interface Batch6FeatureSpec {
  readonly key: Batch6FeatureKey;
  readonly featureId: "R11-F26" | "R11-F27" | "R11-F28" | "R11-F29" | "R11-F30";
  readonly title: string;
  readonly contract: string;
  readonly cloudEventType: string;
  readonly restPath: string;
  readonly aliasPath: string;
  readonly slaLabel: string;
}

export const BATCH6_FEATURES: Readonly<Record<Batch6FeatureKey, Batch6FeatureSpec>> = {
  f26: {
    key: "f26",
    featureId: "R11-F26",
    title: "R25 Branded Email Edge & Inbound Reply Pipe",
    contract: "contracts.download.rpc.v1",
    cloudEventType: "com.kestrel.r11.r25_branded_email_edge_inbound_reply_pipe.v1",
    restPath: "/api/v2/r11/email-edge",
    aliasPath: "/api/v2/agentic_human/r25-branded-email-edge-inbound-reply-pipe",
    slaLabel: "< 120ms enqueue",
  },
  f27: {
    key: "f27",
    featureId: "R11-F27",
    title: "SSO (SAML/OIDC), SCIM & Immutable Audit Log",
    contract: "contracts.auth.rebac.grpc.v1",
    cloudEventType: "com.kestrel.r11.sso_saml_oidc_scim_immutable_audit_log.v1",
    restPath: "/api/v2/r11/sso-scim",
    aliasPath: "/api/v2/agentic_human/sso-saml-oidc-scim-immutable-audit-log",
    slaLabel: "< 50ms SCIM-to-ReBAC tuple propagation",
  },
  f28: {
    key: "f28",
    featureId: "R11-F28",
    title: "R42 LightRAG Multi-Hop Context Enrichment",
    contract: "contracts.rag.graph.http.v1",
    cloudEventType: "com.kestrel.r11.r42_lightrag_multi_hop_context_enrichment.v1",
    restPath: "/api/v2/r11/lightrag-graph",
    aliasPath: "/api/v2/agentic_human/r42-lightrag-multi-hop-context-enrichment",
    slaLabel: "< 200ms P95 2-hop hybrid graph query",
  },
  f29: {
    key: "f29",
    featureId: "R11-F29",
    title: "R02 Multilingual TTS & R10 Voice Command Mode",
    contract: "contracts.audio.tts.http.v1",
    cloudEventType: "com.kestrel.r11.r02_multilingual_tts_r10_voice_command_mode.v1",
    restPath: "/api/v2/r11/voice-tts",
    aliasPath: "/api/v2/agentic_human/r02-multilingual-tts-r10-voice-command-mode",
    slaLabel: "< 220ms TTFA streaming audio",
  },
  f30: {
    key: "f30",
    featureId: "R11-F30",
    title: "R34 Neural OCR & R43 Attachment Ingestion",
    contract: "contracts.pdf.ops.http.v1",
    cloudEventType: "com.kestrel.r11.r34_neural_ocr_r43_attachment_ingestion.v1",
    restPath: "/api/v2/r11/neural-ocr",
    aliasPath: "/api/v2/agentic_human/r34-neural-ocr-r43-attachment-ingestion",
    slaLabel: "< 180ms/page CPU fast-path",
  },
};

export const F26CreateSchema = z.object({
  fromDomain: z.string().trim().min(3).max(120),
  recipient: z.string().trim().email(),
  subject: z.string().trim().min(1).max(200),
  bodyPreview: z.string().trim().min(1).max(2000),
  mtaStsMode: z.enum(["enforce", "testing", "none"]).default("enforce"),
  dkimSelector: z.string().trim().min(2).max(64).default("kestrel2026"),
  replyThreadId: z.string().trim().min(2).max(120).optional(),
  enqueueLatencyMs: z.number().min(0).max(5000).default(42),
});

export const F27CreateSchema = z.object({
  idpProtocol: z.enum(["saml2", "oidc"]),
  issuerUri: z.string().trim().url(),
  scimGroupId: z.string().trim().min(2).max(120),
  memberSubjectIds: z.array(z.string().trim().min(2).max(120)).min(1).max(50),
  targetRole: z.enum(["owner", "admin", "editor", "viewer"]).default("editor"),
  previousAuditHash: z.string().trim().min(8).max(128).default("0000000000000000"),
  propagationMs: z.number().min(0).max(5000).default(18),
});

export const F28CreateSchema = z.object({
  workspaceGraphId: z.string().trim().min(2).max(120),
  seedEntity: z.string().trim().min(1).max(120),
  edges: z
    .array(
      z.object({
        source: z.string().trim().min(1).max(120),
        relation: z.string().trim().min(1).max(80),
        target: z.string().trim().min(1).max(120),
        weight: z.number().min(0).max(1).default(0.8),
      })
    )
    .min(1)
    .max(40),
  maxHops: z.number().int().min(1).max(3).default(2),
  queryLatencyMs: z.number().min(0).max(5000).default(85),
});

export const F29CreateSchema = z.object({
  locale: z.string().trim().min(2).max(16).default("en-US"),
  voiceModel: z.string().trim().min(2).max(80).default("kokoro-v1-multilingual"),
  codec: z.enum(["opus", "pcm16"]).default("opus"),
  sampleRateHz: z.number().int().min(8000).max(48000).default(24000),
  vadThreshold: z.number().min(0.1).max(0.95).default(0.5),
  transcript: z.string().trim().min(1).max(2000),
  ttfaMs: z.number().min(0).max(5000).default(145),
});

export const F30CreateSchema = z.object({
  attachmentName: z.string().trim().min(2).max(180),
  pageCount: z.number().int().min(1).max(500).default(1),
  confidenceScore: z.number().min(0).max(1),
  extractedLines: z.array(z.string().trim().min(1).max(400)).min(1).max(50),
  latencyPerPageMs: z.number().min(0).max(5000).default(110),
});

export const Batch6PatchSchema = z.object({
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.string().trim().min(1).max(64).optional(),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch6DeleteSchema = z.object({
  id: z.string().trim().min(1),
});

export function signDkimEmailDispatch(
  input: z.infer<typeof F26CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly dkimBodyHash: string;
  readonly dkimSignature: string;
  readonly replyToken: string;
  readonly mtaStsCompliant: boolean;
  readonly slaMet: boolean;
} {
  const dkimBodyHash = sha256Hex(`${input.subject}\n${input.bodyPreview}`);
  const canonicalHeader = `v=1; a=hmac-sha256; d=${input.fromDomain}; s=${input.dkimSelector}; bh=${dkimBodyHash}; t=${tenantId}`;
  const dkimSignature = hmacSha256Hex(canonicalHeader, signingSecret);
  const replySeed = `${tenantId}:${input.replyThreadId ?? "root"}:${input.recipient}`;
  const replyToken = hmacSha256Hex(replySeed, signingSecret).slice(0, 32);
  return {
    dkimBodyHash,
    dkimSignature,
    replyToken,
    mtaStsCompliant: input.mtaStsMode === "enforce",
    slaMet: input.enqueueLatencyMs < 120,
  };
}

export function verifyInboundReplyToken(
  tenantId: string,
  replyThreadId: string,
  recipient: string,
  candidateToken: string,
  signingSecret: string
): boolean {
  const expected = hmacSha256Hex(
    `${tenantId}:${replyThreadId}:${recipient}`,
    signingSecret
  ).slice(0, 32);
  return constantTimeEqualHex(expected, candidateToken);
}

export function mapScimGroupToRebacTuples(
  input: z.infer<typeof F27CreateSchema>,
  tenantId: string
): {
  readonly tuples: readonly {
    readonly object: string;
    readonly relation: string;
    readonly subject: string;
  }[];
  readonly auditChainHash: string;
  readonly slaMet: boolean;
} {
  const uniqueSubjects = Array.from(new Set(input.memberSubjectIds)).sort();
  const tuples = uniqueSubjects.map((subjectId) => ({
    object: `tenant:${tenantId}/group:${input.scimGroupId}`,
    relation: input.targetRole,
    subject: `user:${subjectId}`,
  }));
  const auditChainHash = sha256Hex(
    `${input.previousAuditHash}|${tenantId}|${input.idpProtocol}|${input.issuerUri}|${canonicalChecksum(tuples)}`
  );
  return {
    tuples,
    auditChainHash,
    slaMet: input.propagationMs < 50,
  };
}

export function extractLightRagMultiHopGraph(input: z.infer<typeof F28CreateSchema>): {
  readonly visitedEntities: readonly string[];
  readonly matchedEdges: readonly {
    readonly source: string;
    readonly relation: string;
    readonly target: string;
    readonly weight: number;
    readonly hop: number;
  }[];
  readonly graphDigest: string;
  readonly slaMet: boolean;
} {
  const visited = new Set<string>([input.seedEntity]);
  let frontier = new Set<string>([input.seedEntity]);
  const matchedEdges: {
    source: string;
    relation: string;
    target: string;
    weight: number;
    hop: number;
  }[] = [];

  for (let hop = 1; hop <= input.maxHops; hop += 1) {
    const nextFrontier = new Set<string>();
    for (const edge of input.edges) {
      if (frontier.has(edge.source)) {
        matchedEdges.push({ ...edge, hop });
        if (!visited.has(edge.target)) {
          visited.add(edge.target);
          nextFrontier.add(edge.target);
        }
      }
    }
    frontier = nextFrontier;
    if (frontier.size === 0) break;
  }

  const visitedEntities = Array.from(visited as Set<string>).sort();
  const graphDigest = canonicalChecksum({
    workspaceGraphId: input.workspaceGraphId,
    seedEntity: input.seedEntity,
    visitedEntities,
    matchedEdges,
  });

  return {
    visitedEntities,
    matchedEdges,
    graphDigest,
    slaMet: input.queryLatencyMs < 200,
  };
}

export function planVoiceTtsSession(input: z.infer<typeof F29CreateSchema>): {
  readonly chunkCount: number;
  readonly frameDurationMs: number;
  readonly vadEndpointMode: "aggressive" | "balanced" | "conservative";
  readonly sessionDigest: string;
  readonly slaMet: boolean;
} {
  const frameDurationMs = input.codec === "opus" ? 20 : 40;
  const wordCount = input.transcript.split(/\s+/).filter(Boolean).length;
  const estimatedDurationMs = Math.max(400, wordCount * 320);
  const chunkCount = Math.max(1, Math.ceil(estimatedDurationMs / frameDurationMs));
  const vadEndpointMode: "aggressive" | "balanced" | "conservative" =
    input.vadThreshold >= 0.7 ? "aggressive" : input.vadThreshold <= 0.35 ? "conservative" : "balanced";

  const sessionDigest = canonicalChecksum({
    locale: input.locale,
    voiceModel: input.voiceModel,
    codec: input.codec,
    sampleRateHz: input.sampleRateHz,
    chunkCount,
    transcriptHash: sha256Hex(input.transcript),
  });

  return {
    chunkCount,
    frameDurationMs,
    vadEndpointMode,
    sessionDigest,
    slaMet: input.ttfaMs < 220,
  };
}

export function routeNeuralOcrPipeline(input: z.infer<typeof F30CreateSchema>): {
  readonly selectedEngine: "tesseract-cpu-fast" | "surya-layout" | "paddle-ocr-v4" | "minicpm-v-vision";
  readonly wordBoxes: readonly {
    readonly text: string;
    readonly page: number;
    readonly bbox: readonly [number, number, number, number];
  }[];
  readonly markdownTable: string;
  readonly artifactDigest: string;
  readonly slaMet: boolean;
} {
  const selectedEngine =
    input.confidenceScore >= 0.9
      ? "tesseract-cpu-fast"
      : input.confidenceScore >= 0.75
        ? "surya-layout"
        : input.confidenceScore >= 0.55
          ? "paddle-ocr-v4"
          : "minicpm-v-vision";

  const wordBoxes = input.extractedLines.map((line, index) => ({
    text: line,
    page: (index % input.pageCount) + 1,
    bbox: [12, 24 + index * 18, Math.min(580, 12 + line.length * 7), 40 + index * 18] as const,
  }));

  const rows = wordBoxes.map(
    (box, idx) => `| ${idx + 1} | ${box.page} | ${box.text.replace(/\|/g, "\\|")} |`
  );
  const markdownTable = ["| Line | Page | Extracted Text |", "| --- | --- | --- |", ...rows].join("\n");
  const artifactDigest = canonicalChecksum({
    attachmentName: input.attachmentName,
    selectedEngine,
    wordBoxes,
  });

  return {
    selectedEngine,
    wordBoxes,
    markdownTable,
    artifactDigest,
    slaMet: input.latencyPerPageMs < 180,
  };
}

export interface Batch6CloudEvent {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildBatch6CloudEvent(params: {
  readonly id: string;
  readonly feature: Batch6FeatureKey;
  readonly tenantId: string;
  readonly recordId: string;
  readonly action: "created" | "updated" | "deleted";
  readonly data: Record<string, unknown>;
}): Batch6CloudEvent {
  const spec = BATCH6_FEATURES[params.feature];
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

export function buildBatch6SseStream(
  feature: Batch6FeatureKey,
  events: readonly Batch6CloudEvent[]
): Response {
  const encoder = new TextEncoder();
  const spec = BATCH6_FEATURES[feature];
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

export class Batch6ResilienceController {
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
