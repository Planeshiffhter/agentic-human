import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  canonicalChecksum,
  hmacSha256Hex,
} from "../crypto";
import type { Batch1FeatureKey } from "./repository";

export interface Batch1FeatureMetadata {
  readonly key: Batch1FeatureKey;
  readonly featureId: string;
  readonly name: string;
  readonly eventType: string;
  readonly shortRoute: string;
  readonly roadmapSlug: string;
}

export const BATCH1_FEATURES: Readonly<Record<Batch1FeatureKey, Batch1FeatureMetadata>> = {
  f01: {
    key: "f01",
    featureId: "R11-F01",
    name: "Yjs/Hocuspocus Shared CRDT Sync Hub",
    eventType: "com.kestrel.r11.yjs_hocuspocus_shared_crdt_sync_hub.v1",
    shortRoute: "/api/v2/r11/sync-hub",
    roadmapSlug: "/api/v2/agentic_human/yjs-hocuspocus-shared-crdt-sync-hub",
  },
  f02: {
    key: "f02",
    featureId: "R11-F02",
    name: "Multi-Agent Daemon Task Board",
    eventType: "com.kestrel.r11.multi_agent_daemon_task_board.v1",
    shortRoute: "/api/v2/r11/task-board",
    roadmapSlug: "/api/v2/agentic_human/multi-agent-daemon-task-board",
  },
  f03: {
    key: "f03",
    featureId: "R11-F03",
    name: "Live Human-Agent Co-Editing Presence",
    eventType: "com.kestrel.r11.live_human_agent_co_editing_presence.v1",
    shortRoute: "/api/v2/r11/co-editing-presence",
    roadmapSlug: "/api/v2/agentic_human/live-human-agent-co-editing-presence",
  },
  f04: {
    key: "f04",
    featureId: "R11-F04",
    name: "Agent Execution Replay & Audit Trail",
    eventType: "com.kestrel.r11.agent_execution_replay_audit_trail.v1",
    shortRoute: "/api/v2/r11/execution-replay",
    roadmapSlug: "/api/v2/agentic_human/agent-execution-replay-audit-trail",
  },
  f05: {
    key: "f05",
    featureId: "R11-F05",
    name: "Scoped Tool Approval Queues",
    eventType: "com.kestrel.r11.scoped_tool_approval_queues.v1",
    shortRoute: "/api/v2/r11/approval-queues",
    roadmapSlug: "/api/v2/agentic_human/scoped-tool-approval-queues",
  },
};

const DagEdgeSchema = z.object({
  from: z.string().min(1).max(128),
  to: z.string().min(1).max(128),
});

export const F01CreateSchema = z.object({
  roomId: z.string().min(1).max(128),
  documentTitle: z.string().min(1).max(200),
  stateVectorHex: z.string().regex(/^[0-9a-fA-F]*$/).max(4096).default(""),
  nodes: z.array(z.string().min(1).max(128)).min(1).max(200),
  edges: z.array(DagEdgeSchema).max(500).default([]),
});

export const F02CreateSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  taskTitle: z.string().min(1).max(200),
  agentPool: z.string().min(1).max(100),
  priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  maxConcurrency: z.number().int().min(1).max(64).default(4),
  estimatedUnits: z.number().int().min(1).max(100_000).default(100),
});

export const F03CreateSchema = z.object({
  roomId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  cursorOffset: z.number().int().min(0).max(10_000_000),
  vectorClock: z.record(z.string().min(1), z.number().int().min(0)),
  statusLabel: z.enum(["active", "idle", "co-editing"]).default("co-editing"),
});

export const F04CreateSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  runId: z.string().trim().min(1).max(128),
  stepSummary: z.string().trim().min(1).max(500),
  sourceSpans: z.array(z.strictObject({
    file: z.string().trim().min(1).max(256),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
  }).refine((span) => span.startLine <= span.endLine, "Invalid line range")).max(50).default([]),
  confidence: z.number().min(0).max(1).optional(),
  expectedVersion: z.number().int().nonnegative().optional(),
});

export const F05CreateSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  toolName: z.string().min(1).max(128),
  requestedScope: z.string().min(1).max(256),
  rationale: z.string().min(1).max(500),
  policyNodes: z.array(z.string().min(1).max(128)).min(1).max(100).refine(nodes => new Set(nodes).size === nodes.length),
  policyEdges: z.array(DagEdgeSchema).max(250).default([]),
  decision: z.enum(["pending", "approved", "rejected"]).default("pending"),
});

export const PatchRecordSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum(["active", "queued", "completed", "pending", "approved", "rejected"]),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const DeleteRecordSchema = z.object({
  id: z.string().min(1).max(128),
});

/**
 * Kahn's topological sort algorithm — rejects cyclic DAGs deterministically.
 */
export function validateAcyclicDag(
  nodes: readonly string[],
  edges: readonly { from: string; to: string }[]
): { valid: true; topologicalOrder: string[] } | { valid: false; reason: string } {
  const nodeSet = new Set(nodes);
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodeSet) {
    inDegree.set(node, 0);
    adjacency.set(node, []);
  }

  for (const edge of edges) {
    if (!nodeSet.has(edge.from) || !nodeSet.has(edge.to)) {
      return {
        valid: false,
        reason: `Edge references undeclared node (${edge.from} -> ${edge.to})`,
      };
    }
    if (edge.from === edge.to) {
      return { valid: false, reason: `Self-loop detected on node ${edge.from}` };
    }
    adjacency.get(edge.from)?.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [node, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(node);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    order.push(current);
    for (const neighbor of adjacency.get(current) ?? []) {
      const nextDeg = (inDegree.get(neighbor) ?? 1) - 1;
      inDegree.set(neighbor, nextDeg);
      if (nextDeg === 0) {
        queue.push(neighbor);
      }
    }
  }

  if (order.length !== nodeSet.size) {
    return { valid: false, reason: "Cyclic dependency graph detected" };
  }
  return { valid: true, topologicalOrder: order };
}

/**
 * Deterministic vector-clock merge for R11-F03 presence reconciliation.
 */
export function mergeVectorClocks(
  base: Readonly<Record<string, number>>,
  incoming: Readonly<Record<string, number>>
): Record<string, number> {
  const merged: Record<string, number> = { ...base };
  for (const [actor, tick] of Object.entries(incoming)) {
    const existing = merged[actor] ?? 0;
    merged[actor] = Math.max(existing, tick);
  }
  return merged;
}

/**
 * Real HMAC-SHA256 approval seal for R11-F05 (never exposes signing secret).
 */
export function computeApprovalSeal(
  params: {
    tenantId: string;
    recordId: string;
    toolName: string;
    requestedScope: string;
    decision: string;
    actorId: string;
  },
  signingSecret: string
): string {
  const canonical = canonicalChecksum(params);
  return hmacSha256Hex(canonical, signingSecret);
}

export interface CloudEventEnvelope {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly subject: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly data: Record<string, unknown>;
}

export function buildCloudEvent(
  feature: Batch1FeatureKey,
  tenantId: string,
  subjectId: string,
  data: Record<string, unknown>
): CloudEventEnvelope {
  const meta = BATCH1_FEATURES[feature];
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: `/multica/r11/${meta.key}/${tenantId}`,
    type: meta.eventType,
    subject: subjectId,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    data,
  };
}

export function buildSseProgressStream(
  feature: Batch1FeatureKey,
  tenantId: string,
  records: readonly Record<string, unknown>[]
): Response {
  const meta = BATCH1_FEATURES[feature];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const event = buildCloudEvent(feature, tenantId, "snapshot", {
        featureId: meta.featureId,
        count: records.length,
        records,
      });
      controller.enqueue(
        encoder.encode(`event: ${meta.eventType}\ndata: ${JSON.stringify(event)}\n\n`)
      );
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
    },
  });
}

/**
 * Per-tenant sliding-window circuit breaker (5 fails / 30s) and per-tenant token-bucket rate limiter.
 * Strictly tenant-scoped (never a global cross-tenant degradedMode singleton).
 */
export class TenantResilienceController {
  private readonly failureWindows = new Map<string, number[]>();
  private readonly degradedTenants = new Set<string>();
  private readonly buckets = new Map<string, { tokens: number; lastRefillMs: number }>();

  constructor(
    private readonly maxRequestsPerWindow = 60,
    private readonly windowMs = 60_000,
    private readonly circuitThreshold = 5,
    private readonly circuitWindowMs = 30_000
  ) {}

  consumeRateLimit(tenantId: string, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(tenantId);
    if (!existing) {
      this.buckets.set(tenantId, {
        tokens: this.maxRequestsPerWindow - 1,
        lastRefillMs: nowMs,
      });
      return true;
    }
    const elapsed = Math.max(0, nowMs - existing.lastRefillMs);
    const refill = Math.floor((elapsed / this.windowMs) * this.maxRequestsPerWindow);
    const nextTokens = Math.min(this.maxRequestsPerWindow, existing.tokens + refill);
    if (nextTokens <= 0) {
      this.buckets.set(tenantId, { tokens: 0, lastRefillMs: nowMs });
      return false;
    }
    this.buckets.set(tenantId, {
      tokens: nextTokens - 1,
      lastRefillMs: refill > 0 ? nowMs : existing.lastRefillMs,
    });
    return true;
  }

  recordFailure(tenantId: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.circuitWindowMs;
    const recent = (this.failureWindows.get(tenantId) ?? []).filter((ts) => ts >= cutoff);
    recent.push(nowMs);
    this.failureWindows.set(tenantId, recent);
    if (recent.length >= this.circuitThreshold) {
      this.degradedTenants.add(tenantId);
      return true;
    }
    return false;
  }

  isTenantDegraded(tenantId: string): boolean {
    return this.degradedTenants.has(tenantId);
  }

  clearTenantDegraded(tenantId: string): void {
    this.degradedTenants.delete(tenantId);
    this.failureWindows.delete(tenantId);
  }
}
