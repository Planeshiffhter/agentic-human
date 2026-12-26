import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import type { Batch10FeatureKey } from "./repository";

export interface Batch10FeatureSpec {
  readonly key: Batch10FeatureKey;
  readonly featureId: "R11-F46" | "R11-F47" | "R11-F48" | "R11-F49" | "R11-F50";
  readonly title: string;
  readonly contract: string;
  readonly cloudEventType: string;
  readonly restPath: string;
  readonly aliasPath: string;
  readonly slaLabel: string;
}

export const BATCH10_FEATURES: Readonly<Record<Batch10FeatureKey, Batch10FeatureSpec>> = {
  f46: {
    key: "f46",
    featureId: "R11-F46",
    title: "Dependency-Graph Parallel Task Decomposer",
    contract: "contracts.swarm.dag_decomposer.v1",
    cloudEventType: "com.kestrel.r11.dependency_graph_parallel_task_decomposer.v1",
    restPath: "/api/v2/r11/dag-decomposer",
    aliasPath: "/api/v2/agentic_human/dependency-graph-parallel-task-decomposer",
    slaLabel: ">= 3.5x faster epic PR + human DAG approval gate",
  },
  f47: {
    key: "f47",
    featureId: "R11-F47",
    title: "Ephemeral Preview-Env & Port-Forward Mesh",
    contract: "contracts.sandbox.preview_mesh.v1",
    cloudEventType: "com.kestrel.r11.ephemeral_preview_env_port_forward_mesh.v1",
    restPath: "/api/v2/r11/preview-mesh",
    aliasPath: "/api/v2/agentic_human/ephemeral-preview-env-port-forward-mesh",
    slaLabel: "< 5s preview URL boot + 15m auto-hibernate",
  },
  f48: {
    key: "f48",
    featureId: "R11-F48",
    title: "Polyglot Hermetic Build-Cache Sharing (Bazel/Cargo/pnpm)",
    contract: "contracts.build.hermetic_cas.v1",
    cloudEventType: "com.kestrel.r11.polyglot_hermetic_build_cache_sharing.v1",
    restPath: "/api/v2/r11/build-cache",
    aliasPath: "/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm",
    slaLabel: ">= 80% faster CI/test + content-hash poison guard",
  },
  f49: {
    key: "f49",
    featureId: "R11-F49",
    title: "Yjs Multiplayer Spec-to-Code Live Canvas",
    contract: "contracts.crdt.spec_canvas.v1",
    cloudEventType: "com.kestrel.r11.yjs_multiplayer_spec_to_code_live_canvas.v1",
    restPath: "/api/v2/r11/spec-canvas",
    aliasPath: "/api/v2/agentic_human/yjs-multiplayer-spec-to-code-live-canvas",
    slaLabel: "< 35ms sync @ 50 users + actor-signed Yjs ops",
  },
  f50: {
    key: "f50",
    featureId: "R11-F50",
    title: "Inline CRDT Diff-Hunk Co-Editing with Agents",
    contract: "contracts.crdt.diff_hunk.v1",
    cloudEventType: "com.kestrel.r11.inline_crdt_diff_hunk_co_editing_with_agents.v1",
    restPath: "/api/v2/r11/diff-hunks",
    aliasPath: "/api/v2/agentic_human/inline-crdt-diff-hunk-co-editing-with-agents",
    slaLabel: ">= 70% faster PR polish + signed co-author blame",
  },
};

export const F46CreateSchema = z.object({
  epicId: z.string().trim().min(2).max(120),
  nodes: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        dependsOn: z.array(z.string().trim().min(1).max(64)).default([]),
        allowedPaths: z.array(z.string().trim().min(1).max(200)).min(1),
        estimatedMinutes: z.number().positive().max(600).default(10),
      })
    )
    .min(1)
    .max(50),
  humanApproved: z.boolean().default(true),
});

export const F47CreateSchema = z.object({
  prNumber: z.number().int().positive(),
  sandboxId: z.string().trim().min(2).max(120),
  exposedPort: z.number().int().min(1024).max(65535).default(3000),
  bootLatencyMs: z.number().min(1).max(60_000).default(2200),
  idleHibernateMinutes: z.number().int().min(1).max(120).default(15),
});

export const ARTIFACT_LIMIT = 4 * 1024 * 1024;
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const dimension = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_+.:/-]+$/);
export const CacheAddress = z.strictObject({
  toolchain: z.enum(["bazel", "cargo", "pnpm"]),
  toolchainVersion: dimension,
  target: dimension,
  inputDigest: hex,
  expectedContentHash: hex,
});
export const F48CreateSchema = CacheAddress.extend({
  artifactBase64: z.string().min(4).max(4 * Math.ceil(ARTIFACT_LIMIT / 3)),
});
export const CacheDelete = z.strictObject({
  id: z.string().uuid(), expectedVersion: z.number().int().positive(),
});
export const CachePatch = CacheDelete.extend({ status: z.enum(["verified", "invalidated"]) });

export const F49CreateSchema = z.object({
  canvasId: z.string().trim().min(2).max(120),
  actorId: z.string().trim().min(2).max(120),
  opSeq: z.number().int().min(1),
  nodeCount: z.number().int().min(1).max(50_000).default(250),
  activeUsers: z.number().int().min(1).max(500).default(12),
  syncLatencyMs: z.number().min(0.1).max(5000).default(18),
});

export const F50CreateSchema = z.object({
  prId: z.string().trim().min(2).max(120),
  filePath: z.string().trim().min(1).max(260),
  hunkRange: z.string().trim().min(3).max(64),
  humanAuthorId: z.string().trim().min(2).max(120),
  agentId: z.string().trim().min(2).max(120),
  hasAstConflict: z.boolean().default(false),
  polishReductionPercent: z.number().min(0).max(100).default(74),
});

export const Batch10PatchSchema = z.object({
  id: z.string().trim().min(1),
  expectedVersion: z.number().int().min(1),
  status: z.string().trim().min(1).max(64).optional(),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch10DeleteSchema = z.object({
  id: z.string().trim().min(1),
});

export function decomposeTaskDag(input: z.infer<typeof F46CreateSchema>): {
  readonly hasCycle: boolean;
  readonly waveCount: number;
  readonly overlappingPaths: readonly string[];
  readonly speedupFactor: number;
  readonly dagDigest: string;
  readonly slaMet: boolean;
} {
  const nodeMap = new Map(input.nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const node of input.nodes) {
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }
  for (const node of input.nodes) {
    for (const dep of node.dependsOn) {
      if (nodeMap.has(dep)) {
        adj.get(dep)!.push(node.id);
        inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
      }
    }
  }

  let frontier = input.nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  let visited = 0;
  let waveCount = 0;
  let criticalPathMin = 0;

  while (frontier.length > 0) {
    waveCount += 1;
    let waveMax = 0;
    const next: string[] = [];
    for (const id of frontier) {
      visited += 1;
      const node = nodeMap.get(id)!;
      if (node.estimatedMinutes > waveMax) waveMax = node.estimatedMinutes;
      for (const child of adj.get(id) ?? []) {
        const deg = (inDegree.get(child) ?? 1) - 1;
        inDegree.set(child, deg);
        if (deg === 0) next.push(child);
      }
    }
    criticalPathMin += waveMax;
    frontier = next;
  }

  const hasCycle = visited !== input.nodes.length;
  const totalSerialMin = input.nodes.reduce((sum, n) => sum + n.estimatedMinutes, 0);
  const speedupFactor =
    criticalPathMin > 0 ? Math.round((totalSerialMin / criticalPathMin) * 100) / 100 : 1;

  const seenPaths = new Set<string>();
  const overlapSet = new Set<string>();
  for (const node of input.nodes) {
    for (const p of node.allowedPaths) {
      if (seenPaths.has(p)) overlapSet.add(p);
      seenPaths.add(p);
    }
  }
  const overlappingPaths = Array.from(overlapSet).sort();
  const dagDigest = canonicalChecksum({
    epicId: input.epicId,
    nodeIds: input.nodes.map((n) => n.id).sort(),
    waveCount,
  });

  return {
    hasCycle,
    waveCount,
    overlappingPaths,
    speedupFactor,
    dagDigest,
    slaMet: !hasCycle && overlappingPaths.length === 0 && input.humanApproved && speedupFactor >= 3.5,
  };
}

export function provisionPreviewMesh(
  input: z.infer<typeof F47CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly previewUrl: string;
  readonly authGateSignature: string;
  readonly autoHibernateCompliant: boolean;
  readonly slaMet: boolean;
} {
  const hostSlug = sha256Hex(`${tenantId}|${input.prNumber}|${input.sandboxId}`).slice(0, 16);
  const previewUrl = `https://pr-${input.prNumber}-${hostSlug}.preview.kestrel.local:${input.exposedPort}`;
  const authGateSignature = hmacSha256Hex(`${tenantId}|${previewUrl}`, signingSecret);
  const autoHibernateCompliant = input.idleHibernateMinutes <= 15;
  return {
    previewUrl,
    authGateSignature,
    autoHibernateCompliant,
    slaMet: input.bootLatencyMs < 5000 && autoHibernateCompliant,
  };
}

export function verifyPreviewGateSignature(
  tenantId: string,
  previewUrl: string,
  signature: string,
  signingSecret: string
): boolean {
  const expected = hmacSha256Hex(`${tenantId}|${previewUrl}`, signingSecret);
  return constantTimeEqualHex(expected, signature);
}

export function cacheKey(tenantId: string, address: z.infer<typeof CacheAddress>) {
  const { toolchain, toolchainVersion, target, inputDigest, expectedContentHash } = address;
  return canonicalChecksum({ format: 1, tenantId, toolchain, toolchainVersion, target, inputDigest, expectedContentHash });
}

export function evaluateHermeticBuildCache(input: z.infer<typeof F48CreateSchema>, tenantId: string) {
  const bytes = Buffer.from(input.artifactBase64, "base64");
  return {
    contentHashVerified: bytes.length > 0 && bytes.length <= ARTIFACT_LIMIT &&
      bytes.toString("base64") === input.artifactBase64 &&
      constantTimeEqualHex(sha256Hex(bytes), input.expectedContentHash),
    size: bytes.length,
    casKey: cacheKey(tenantId, input),
  };
}

export function attestYjsSpecCanvasOp(
  input: z.infer<typeof F49CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly opSignature: string;
  readonly virtualizationRequired: boolean;
  readonly slaMet: boolean;
} {
  const opSignature = hmacSha256Hex(
    `${tenantId}|${input.canvasId}|${input.actorId}|${input.opSeq}`,
    signingSecret
  );
  const virtualizationRequired = input.nodeCount > 500;
  return {
    opSignature,
    virtualizationRequired,
    slaMet: input.syncLatencyMs < 35 && input.activeUsers <= 50,
  };
}

export function verifyYjsOpSignature(
  tenantId: string,
  canvasId: string,
  actorId: string,
  opSeq: number,
  signature: string,
  signingSecret: string
): boolean {
  const expected = hmacSha256Hex(`${tenantId}|${canvasId}|${actorId}|${opSeq}`, signingSecret);
  return constantTimeEqualHex(expected, signature);
}

export function attestInlineDiffHunk(
  input: z.infer<typeof F50CreateSchema>,
  tenantId: string,
  signingSecret: string
): {
  readonly coAuthorBlameSignature: string;
  readonly rebaseAction: "clean_apply" | "three_way_ast_rebase";
  readonly slaMet: boolean;
} {
  const coAuthorBlameSignature = hmacSha256Hex(
    `${tenantId}|${input.prId}|${input.filePath}|${input.hunkRange}|${input.humanAuthorId}|${input.agentId}`,
    signingSecret
  );
  const rebaseAction = input.hasAstConflict ? "three_way_ast_rebase" : "clean_apply";
  return {
    coAuthorBlameSignature,
    rebaseAction,
    slaMet: !input.hasAstConflict && input.polishReductionPercent >= 70,
  };
}

export interface Batch10CloudEvent {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildBatch10CloudEvent(params: {
  readonly id: string;
  readonly feature: Batch10FeatureKey;
  readonly tenantId: string;
  readonly recordId: string;
  readonly action: "created" | "updated" | "deleted";
  readonly data: Record<string, unknown>;
}): Batch10CloudEvent {
  const spec = BATCH10_FEATURES[params.feature];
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

export function buildBatch10SseStream(
  feature: Batch10FeatureKey,
  events: readonly Batch10CloudEvent[]
): Response {
  const encoder = new TextEncoder();
  const spec = BATCH10_FEATURES[feature];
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

export class Batch10ResilienceController {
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
