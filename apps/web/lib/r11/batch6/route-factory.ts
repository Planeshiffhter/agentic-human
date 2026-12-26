import { withR11Runtime } from "../runtime";
import { randomUUID } from "node:crypto";
import {
  createNoStoreJsonResponse,
  createPgAuthLookup,
  enforceR11AuthGuard,
  type AuthLookupPort,
} from "../auth-guard";
import { getValidatedSigningSecret } from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  BATCH6_FEATURES,
  Batch6DeleteSchema,
  Batch6PatchSchema,
  type Batch6ResilienceController,
  buildBatch6CloudEvent,
  buildBatch6SseStream,
  extractLightRagMultiHopGraph,
  F26CreateSchema,
  F27CreateSchema,
  F28CreateSchema,
  F29CreateSchema,
  F30CreateSchema,
  mapScimGroupToRebacTuples,
  planVoiceTtsSession,
  routeNeuralOcrPipeline,
  signDkimEmailDispatch,
} from "./domain";
import { PgBatch6Repository, type Batch6FeatureKey } from "./repository";

export interface Batch6HandlerDeps {
  readonly repo: PgBatch6Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch6ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch6HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch6Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch6FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f26") {
    const parsed = F26CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F26 payload",
      };
    }
    const signed = signDkimEmailDispatch(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: signed.mtaStsCompliant && signed.slaMet ? "dispatched" : "degraded_relay",
      payload: {
        fromDomain: parsed.data.fromDomain,
        recipient: parsed.data.recipient,
        subject: parsed.data.subject,
        mtaStsMode: parsed.data.mtaStsMode,
        dkimSelector: parsed.data.dkimSelector,
        dkimBodyHash: signed.dkimBodyHash,
        dkimSignature: signed.dkimSignature,
        replyToken: signed.replyToken,
        mtaStsCompliant: signed.mtaStsCompliant,
        slaMet: signed.slaMet,
      },
    };
  }

  if (feature === "f27") {
    const parsed = F27CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F27 payload",
      };
    }
    const mapped = mapScimGroupToRebacTuples(parsed.data, tenantId);
    return {
      ok: true,
      status: mapped.slaMet ? "synced" : "delayed_sync",
      payload: {
        idpProtocol: parsed.data.idpProtocol,
        issuerUri: parsed.data.issuerUri,
        scimGroupId: parsed.data.scimGroupId,
        targetRole: parsed.data.targetRole,
        tupleCount: mapped.tuples.length,
        tuples: mapped.tuples,
        auditChainHash: mapped.auditChainHash,
        slaMet: mapped.slaMet,
      },
    };
  }

  if (feature === "f28") {
    const parsed = F28CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F28 payload",
      };
    }
    const graph = extractLightRagMultiHopGraph(parsed.data);
    return {
      ok: true,
      status: graph.slaMet ? "enriched" : "slow_traversal",
      payload: {
        workspaceGraphId: parsed.data.workspaceGraphId,
        seedEntity: parsed.data.seedEntity,
        maxHops: parsed.data.maxHops,
        visitedEntities: graph.visitedEntities,
        matchedEdgeCount: graph.matchedEdges.length,
        graphDigest: graph.graphDigest,
        slaMet: graph.slaMet,
      },
    };
  }

  if (feature === "f29") {
    const parsed = F29CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F29 payload",
      };
    }
    const session = planVoiceTtsSession(parsed.data);
    return {
      ok: true,
      status: session.slaMet ? "streaming_ready" : "high_ttfa",
      payload: {
        locale: parsed.data.locale,
        voiceModel: parsed.data.voiceModel,
        codec: parsed.data.codec,
        sampleRateHz: parsed.data.sampleRateHz,
        vadEndpointMode: session.vadEndpointMode,
        chunkCount: session.chunkCount,
        frameDurationMs: session.frameDurationMs,
        sessionDigest: session.sessionDigest,
        slaMet: session.slaMet,
      },
    };
  }

  const parsed = F30CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F30 payload",
    };
  }
  const ocr = routeNeuralOcrPipeline(parsed.data);
  return {
    ok: true,
    status: ocr.slaMet ? "extracted" : "fallback_gpu",
    payload: {
      attachmentName: parsed.data.attachmentName,
      pageCount: parsed.data.pageCount,
      confidenceScore: parsed.data.confidenceScore,
      selectedEngine: ocr.selectedEngine,
      wordBoxCount: ocr.wordBoxes.length,
      markdownTable: ocr.markdownTable,
      artifactDigest: ocr.artifactDigest,
      slaMet: ocr.slaMet,
    },
  };
}

export function createBatch6RouteHandlers(
  feature: Batch6FeatureKey,
  injectedDeps?: Batch6HandlerDeps
) {
  if (injectedDeps) return makeHandlers(feature, injectedDeps);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch6FeatureKey, injectedDeps?: Batch6HandlerDeps) {
  const spec = BATCH6_FEATURES[feature];

  async function getDeps(): Promise<Batch6HandlerDeps> {
    if (injectedDeps) return injectedDeps;
    return resolveDefaultDeps();
  }

  async function authenticate(
    request: Request,
    requiredRole: "viewer" | "member" | "admin" | "owner"
  ) {
    const deps = await getDeps();
    const url = new URL(request.url);
    const targetTenantId = url.searchParams.get("tenantId") ?? undefined;
    const auth = await enforceR11AuthGuard(request, {
      requiredRole,
      ...(targetTenantId ? { targetTenantId } : {}),
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    return { deps, auth };
  }

  async function GET(request: Request): Promise<Response> {
    const startMs = performance.now();
    const { deps, auth } = await authenticate(request, "viewer");
    if (!auth.ok) {
      return auth.response;
    }

    const rate = deps.resilience?.consumeRateLimit(auth.principal.tenantId);
    if (rate && !rate.allowed) {
      return createNoStoreJsonResponse(
        { error: "RATE_LIMITED", message: "Per-tenant rate limit exceeded." },
        429
      );
    }

    if (deps.resilience?.isCircuitOpen(auth.principal.tenantId)) {
      return createNoStoreJsonResponse(
        { error: "CIRCUIT_OPEN", message: "Tenant circuit breaker is open." },
        503
      );
    }

    try {
      const records = await deps.repo.listByTenant(feature, auth.principal.tenantId);
      deps.resilience?.recordSuccess(auth.principal.tenantId);
      const latencyMs = measureLatencyMs(startMs);
      const accept = request.headers.get("accept") ?? "";
      if (accept.includes("text/event-stream")) {
        const events = records.map((rec) =>
          buildBatch6CloudEvent({
            id: randomUUID(),
            feature,
            tenantId: auth.principal.tenantId,
            recordId: rec.id,
            action: "updated",
            data: { status: rec.status, version: rec.version, payload: rec.payload },
          })
        );
        return buildBatch6SseStream(feature, events);
      }

      return createNoStoreJsonResponse(
        {
          featureId: spec.featureId,
          contract: spec.contract,
          tenantId: auth.principal.tenantId,
          count: records.length,
          latencyMs,
          records,
        },
        200
      );
    } catch {
      deps.resilience?.recordFailure(auth.principal.tenantId);
      return createNoStoreJsonResponse(
        { error: "STORAGE_FAILURE", message: "Failed to query tenant records." },
        503
      );
    }
  }

  async function POST(request: Request): Promise<Response> {
    const startMs = performance.now();
    const { deps, auth } = await authenticate(request, "member");
    if (!auth.ok) {
      return auth.response;
    }

    const rate = deps.resilience?.consumeRateLimit(auth.principal.tenantId);
    if (rate && !rate.allowed) {
      return createNoStoreJsonResponse(
        { error: "RATE_LIMITED", message: "Per-tenant rate limit exceeded." },
        429
      );
    }

    if (deps.resilience?.isCircuitOpen(auth.principal.tenantId)) {
      return createNoStoreJsonResponse(
        { error: "CIRCUIT_OPEN", message: "Tenant circuit breaker is open." },
        503
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    const computed = computeEnrichedPayload(
      feature,
      rawBody,
      auth.principal.tenantId,
      deps.signingSecret
    );
    if (!computed.ok) {
      return createNoStoreJsonResponse(
        { error: computed.code, message: computed.message },
        computed.statusCode
      );
    }

    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() || `auto-${randomUUID()}`;

    try {
      const { record, replayed } = await deps.repo.create(feature, {
        tenantId: auth.principal.tenantId,
        idempotencyKey,
        status: computed.status,
        payload: computed.payload,
      });
      deps.resilience?.recordSuccess(auth.principal.tenantId);
      const latencyMs = measureLatencyMs(startMs);

      await deps.repo.recordUsageLedger({
        tenantId: auth.principal.tenantId,
        featureId: spec.featureId,
        actorId: auth.principal.actorId,
        operation: replayed ? "create_replayed" : "create",
        unitsConsumed: replayed ? 0 : 1,
        latencyMs,
        recordId: record.id,
      });

      const cloudEvent = buildBatch6CloudEvent({
        id: randomUUID(),
        feature,
        tenantId: auth.principal.tenantId,
        recordId: record.id,
        action: "created",
        data: { status: record.status, version: record.version, payload: record.payload },
      });

      return createNoStoreJsonResponse(
        {
          featureId: spec.featureId,
          contract: spec.contract,
          replayed,
          latencyMs,
          record,
          cloudEvent,
        },
        replayed ? 200 : 201
      );
    } catch {
      deps.resilience?.recordFailure(auth.principal.tenantId);
      return createNoStoreJsonResponse(
        { error: "STORAGE_FAILURE", message: "Failed to persist record." },
        503
      );
    }
  }

  async function PATCH(request: Request): Promise<Response> {
    const startMs = performance.now();
    const { deps, auth } = await authenticate(request, "member");
    if (!auth.ok) {
      return auth.response;
    }

    const rate = deps.resilience?.consumeRateLimit(auth.principal.tenantId);
    if (rate && !rate.allowed) {
      return createNoStoreJsonResponse(
        { error: "RATE_LIMITED", message: "Per-tenant rate limit exceeded." },
        429
      );
    }

    if (deps.resilience?.isCircuitOpen(auth.principal.tenantId)) {
      return createNoStoreJsonResponse(
        { error: "CIRCUIT_OPEN", message: "Tenant circuit breaker is open." },
        503
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    const parsed = Batch6PatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid PATCH payload",
        },
        400
      );
    }

    try {
      const updated = await deps.repo.updateOptimistic(feature, {
        tenantId: auth.principal.tenantId,
        id: parsed.data.id,
        expectedVersion: parsed.data.expectedVersion,
        status: parsed.data.status,
        payloadPatch: parsed.data.payloadPatch,
      });

      if (updated.status === "not_found") {
        return createNoStoreJsonResponse(
          { error: "NOT_FOUND", message: "Record not found for tenant." },
          404
        );
      }

      if (updated.status !== "updated") {
        return createNoStoreJsonResponse(
          {
            error: "VERSION_CONFLICT",
            message: "Optimistic locking version mismatch.",
          },
          409
        );
      }

      deps.resilience?.recordSuccess(auth.principal.tenantId);
      const latencyMs = measureLatencyMs(startMs);

      await deps.repo.recordUsageLedger({
        tenantId: auth.principal.tenantId,
        featureId: spec.featureId,
        actorId: auth.principal.actorId,
        operation: "update",
        unitsConsumed: 1,
        latencyMs,
        recordId: updated.record.id,
      });

      const cloudEvent = buildBatch6CloudEvent({
        id: randomUUID(),
        feature,
        tenantId: auth.principal.tenantId,
        recordId: updated.record.id,
        action: "updated",
        data: {
          status: updated.record.status,
          version: updated.record.version,
          payload: updated.record.payload,
        },
      });

      return createNoStoreJsonResponse(
        {
          featureId: spec.featureId,
          contract: spec.contract,
          latencyMs,
          record: updated.record,
          cloudEvent,
        },
        200
      );
    } catch {
      deps.resilience?.recordFailure(auth.principal.tenantId);
      return createNoStoreJsonResponse(
        { error: "STORAGE_FAILURE", message: "Failed to update record." },
        503
      );
    }
  }

  async function DELETE(request: Request): Promise<Response> {
    const startMs = performance.now();
    const { deps, auth } = await authenticate(request, "admin");
    if (!auth.ok) {
      return auth.response;
    }

    const rate = deps.resilience?.consumeRateLimit(auth.principal.tenantId);
    if (rate && !rate.allowed) {
      return createNoStoreJsonResponse(
        { error: "RATE_LIMITED", message: "Per-tenant rate limit exceeded." },
        429
      );
    }

    if (deps.resilience?.isCircuitOpen(auth.principal.tenantId)) {
      return createNoStoreJsonResponse(
        { error: "CIRCUIT_OPEN", message: "Tenant circuit breaker is open." },
        503
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    const parsed = Batch6DeleteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid DELETE payload",
        },
        400
      );
    }

    try {
      const deleted = await deps.repo.deleteByTenant(
        feature,
        auth.principal.tenantId,
        parsed.data.id
      );
      if (!deleted) {
        return createNoStoreJsonResponse(
          { error: "NOT_FOUND", message: "Record not found for tenant." },
          404
        );
      }

      const latencyMs = measureLatencyMs(startMs);
      await deps.repo.recordUsageLedger({
        tenantId: auth.principal.tenantId,
        featureId: spec.featureId,
        actorId: auth.principal.actorId,
        operation: "delete",
        unitsConsumed: 0,
        latencyMs,
        recordId: parsed.data.id,
      });

      return createNoStoreJsonResponse(
        {
          featureId: spec.featureId,
          deleted: true,
          id: parsed.data.id,
          latencyMs,
        },
        200
      );
    } catch {
      deps.resilience?.recordFailure(auth.principal.tenantId);
      return createNoStoreJsonResponse(
        { error: "STORAGE_FAILURE", message: "Failed to delete record." },
        503
      );
    }
  }

  return { GET, POST, PATCH, DELETE };
}
