import { exportReceipt, type ExportSettings } from "./collector";
import { recordFailure } from "../admission";
import { requestScope } from "../db";
import { canonicalChecksum } from "../crypto";
import { z } from "zod";
import { readArtifact } from "../release-artifact";
import { withR11Runtime } from "../runtime";
import { randomUUID } from "node:crypto";
import {
  createNoStoreJsonResponse,
  createPgAuthLookup,
  enforceR11AuthGuard,
  workspaceForFailure,
  type AuthLookupPort,
} from "../auth-guard";
import { getValidatedSigningSecret } from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  BATCH3_FEATURES,
  Batch3DeleteSchema,
  Batch3PatchSchema,
  type Batch3ResilienceController,
  buildBatch3CloudEvent,
  buildBatch3SseStream,
  computeHybridSearchRrf,
  computeOutboxPartition,
  evaluateQuality,
  evaluateAdaptiveTelemetrySample,
  F11CreateSchema,
  F12CreateSchema,
  F13CreateSchema,
  F14CreateSchema,
  F15CreateSchema,
  signWorkflowOutboxPayload,
  validateMcpToolParams,
  verifyMcpCapabilityToken,
} from "./domain";
import { PgBatch3Repository, type Batch3FeatureKey } from "./repository";

export interface Batch3HandlerDeps {
  readonly collector?: ExportSettings;
  readonly repo: PgBatch3Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch3ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch3HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch3Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch3FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400 | 403 | 409; readonly code: string; readonly message: string } {
  if (feature === "f11") {
    const parsed = F11CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F11 payload",
      };
    }
    const sample = evaluateAdaptiveTelemetrySample(parsed.data);
    return {
      ok: true,
      status: sample.sloBreached ? "alerting" : sample.sampled ? "sampled" : "dropped",
      payload: {
        schemaVersion: 1, inputDigest:canonicalChecksum(parsed.data),
        metricsSent:false,traceSent:false,exported:false,
        traceId: parsed.data.traceId,
        serviceName: parsed.data.serviceName,
        latencyMs: parsed.data.latencyMs,
        sloLatencyThresholdMs: parsed.data.sloLatencyThresholdMs,
        isError: parsed.data.isError,
        costUsd: parsed.data.costUsd,
        sampled: sample.sampled,
        sampleReason: sample.reason,
        sloBreached: sample.sloBreached,
      },
    };
  }

  if (feature === "f12") {
    const parsed = F12CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F12 payload",
      };
    }
    const paramCheck = validateMcpToolParams(parsed.data.requiredParams, parsed.data.params);
    if (!paramCheck.ok) {
      return {
        ok: false,
        statusCode: 400,
        code: "MCP_SCHEMA_VALIDATION_FAILED",
        message: `Missing required MCP parameters: ${paramCheck.missing.join(", ")}`,
      };
    }
    if (
      parsed.data.capabilityToken &&
      !verifyMcpCapabilityToken(
        tenantId,
        parsed.data.toolName,
        parsed.data.capabilityToken,
        signingSecret
      )
    ) {
      return {
        ok: false,
        statusCode: 403,
        code: "INVALID_CAPABILITY_TOKEN",
        message: "MCP capability token verification failed",
      };
    }
    const derivedStatus = parsed.data.requiresHumanApproval
      ? parsed.data.approvalDecision
      : "executed";
    return {
      ok: true,
      status: derivedStatus,
      payload: {
        toolName: parsed.data.toolName,
        requiredParams: parsed.data.requiredParams,
        params: parsed.data.params,
        requiresHumanApproval: parsed.data.requiresHumanApproval,
        capabilityVerified: Boolean(parsed.data.capabilityToken),
        approvalState: derivedStatus,
      },
    };
  }

  if (feature === "f13") {
    const parsed = F13CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F13 payload",
      };
    }
    const eventId = randomUUID();
    const partition = computeOutboxPartition(
      tenantId,
      parsed.data.workflowId,
      parsed.data.partitionCount
    );
    const deliverySignature = signWorkflowOutboxPayload(
      tenantId,
      eventId,
      parsed.data.eventType,
      signingSecret
    );
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        workflowId: parsed.data.workflowId,
        outboxEventId: eventId,
        eventType: parsed.data.eventType,
        partition,
        retryAttempt: parsed.data.retryAttempt,
        deliverySignature,
        eventData: parsed.data.eventData,
      },
    };
  }

  if (feature === "f14") {
    const parsed = F14CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F14 payload",
      };
    }
    const ranked = computeHybridSearchRrf({
      queryText: parsed.data.queryText,
      queryVector: parsed.data.queryVector,
      documents: parsed.data.documents,
      topK: parsed.data.topK,
    });
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        queryText: parsed.data.queryText,
        topK: parsed.data.topK,
        documentCount: parsed.data.documents.length,
        results: ranked,
      },
    };
  }

  const parsed = F15CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F15 payload",
    };
  }
  const payload = evaluateQuality(parsed.data);
  if (!payload) return { ok: false, statusCode: 409, code: "STALE_REVISION", message: "CI and load data must match the target commit" };
  return { ok: true, payload, status: payload.timeout ? "timeout" : payload.gatePassed ? "passed" : "failed" };
}

export function createBatch3RouteHandlers(
  feature: Batch3FeatureKey,
  depsOverride?: Batch3HandlerDeps
) {
  if (depsOverride) return makeHandlers(feature, depsOverride);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch3FeatureKey, depsOverride?: Batch3HandlerDeps) {
  const meta = BATCH3_FEATURES[feature];

  async function getDeps(): Promise<Batch3HandlerDeps> {
    if (depsOverride) return depsOverride;
    return resolveDefaultDeps();
  }

  async function GET(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    const url = new URL(request.url);
    const targetTenantId = url.searchParams.get("tenantId") ?? undefined;
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: "viewer",
      ...(targetTenantId ? { targetTenantId } : {}),
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;

    const { tenantId, actorId } = auth.principal;
    if (deps.resilience?.isDegraded(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "CIRCUIT_OPEN", message: `Circuit breaker open for ${meta.featureId}` } },
        503
      );
    }
    if (deps.resilience && !deps.resilience.consumeRateLimit(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "RATE_LIMITED", message: "Tenant rate limit exceeded" } },
        429
      );
    }

    const rows = feature==="f11"&&url.searchParams.get("pending")==="1"
      ? await deps.repo.pendingWindows(tenantId) : await deps.repo.listByTenant(feature, tenantId);
    const records = feature === "f15" ? rows.filter(r => typeof r.payload.inputDigest === "string").slice(0, 20) : rows;
    const latencyMs = measureLatencyMs(startMs);
    await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "GET",
      unitsConsumed: feature==="f11"?0:1,
      latencyMs,
      recordId: null,
    });

    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/event-stream")) {
      return buildBatch3SseStream(
        feature,
        tenantId,
        records.map((r) => ({ ...r }))
      );
    }

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        tenantId,
        contract: meta.contract,
        degradedMode: deps.resilience?.isDegraded(tenantId) ?? false,
        latencyMs,
        records,
      },
      200
    );
  }

  async function POST(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: feature === "f15" ? "admin" : "member",
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;

    const { tenantId, actorId } = auth.principal;
    if (deps.resilience?.isDegraded(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "CIRCUIT_OPEN", message: `Circuit breaker open for ${meta.featureId}` } },
        503
      );
    }
    if (deps.resilience && !deps.resilience.consumeRateLimit(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "RATE_LIMITED", message: "Tenant rate limit exceeded" } },
        429
      );
    }

    let rawBody: unknown;
    try {
      rawBody = feature === "f15" ? await readArtifact(request) : await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
        400
      );
    }

    const computed = computeEnrichedPayload(feature, rawBody, tenantId, deps.signingSecret);
    if (!computed.ok) {
      return createNoStoreJsonResponse(
        { error: { code: computed.code, message: computed.message } },
        computed.statusCode
      );
    }

    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || `auto-${randomUUID()}`;
    const isDegraded = deps.resilience?.isDegraded(tenantId) ?? false;

    if(feature==="f11"){
      if(!/^[!-~]{1,256}$/.test(request.headers.get("idempotency-key")?.trim()??""))return createNoStoreJsonResponse({error:{code:"MISSING_KEY"}},400);
      const prior=await deps.repo.findByIdempotencyKey(feature,tenantId,idempotencyKey);
      if(!prior&&!await deps.repo.canQueueWindow(tenantId))return createNoStoreJsonResponse({error:{code:"BUFFER_FULL"}},429,{"retry-after":"15"});
    }
    const { record, replayed } = await deps.repo.create(feature, {
      tenantId,
      idempotencyKey,
      status: isDegraded ? "degraded" : computed.status,
      payload: {
        ...computed.payload,
        ...(isDegraded ? { fallbackMode: "deterministic-ses2" } : {}),
      },
    });

    if ((feature === "f15" || feature==="f11") && replayed && computed.payload.inputDigest !== record.payload.inputDigest) {
      return createNoStoreJsonResponse({ error: { code: "IDEMPOTENCY_CONFLICT" } }, 409);
    }
    const latencyMs = measureLatencyMs(startMs);
    if ((feature !== "f15" && feature!=="f11") || !replayed) await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "POST",
      unitsConsumed: replayed ? 0 : 1,
      latencyMs,
      recordId: record.id,
    });

    const cloudEvent = buildBatch3CloudEvent(feature, tenantId, record.id, {
      status: record.status,
      version: record.version,
      replayed,
    });

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        tenantId,
        replayed,
        degradedMode: isDegraded,
        latencyMs,
        record,
        cloudEvent,
      },
      replayed ? 200 : 201
    );
  }

  async function PATCH(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: feature==="f11"?"admin":"member",
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;
  if (feature === "f11") {
      const operation = z.strictObject({schemaVersion:z.literal(1),id:z.uuid(),expectedVersion:z.number().int().positive(),sink:z.enum(["metrics","traces"])});
      const input=operation.safeParse(await request.json().catch(()=>null));
      if(!input.success)return createNoStoreJsonResponse({error:{code:"INVALID_EXPORT"}},400);
      const {tenantId}=auth.principal;
      const {id,expectedVersion,sink}=input.data;
      const row=await deps.repo.lockWindow(tenantId,id);
      if(!row||row.tenantId!==tenantId||row.payload.schemaVersion!==1)return createNoStoreJsonResponse({error:{code:"NOT_FOUND"}},404);
      if(row.version!==expectedVersion)return createNoStoreJsonResponse({error:{code:"VERSION_CONFLICT"}},409);
      const {payload,version,idempotencyKey,status}=row;
      if(row.auditChecksum!==canonicalChecksum({tenantId,idempotencyKey,status,payload,version}))return createNoStoreJsonResponse({error:{code:"INVALID_WINDOW"}},409);
      const field=sink==="metrics"?"metricsSent":"traceSent";
      if(payload[field]===true)return createNoStoreJsonResponse({record:row,tenantId,replayed:true},200);
      if(sink==="traces"&&!payload.sampled)return createNoStoreJsonResponse({error:{code:"NOT_SAMPLED"}},409);
      const sent=await exportReceipt(row,sink,request.signal,deps.collector).catch(()=>false);
      if(!sent){
        const key=requestScope.getStore()?.admissionKey;
        if(key)await recordFailure(key);
        return createNoStoreJsonResponse({error:{code:"OWN14_PROVIDER_UNAVAILABLE",retryable:true,degraded_fallback_used:true,correlation_id:randomUUID()}},503,{"retry-after":"15"});
      }
      const exported=(sink==="metrics"||payload.metricsSent===true)&&(sink==="traces"||!payload.sampled||payload.traceSent===true);
      const updated=await deps.repo.updateWithOptimisticLock("f11",{tenantId,id,expectedVersion,status,payloadPatch:{[field]:true,exported}});
      if(!updated.ok)return createNoStoreJsonResponse({error:{code:"VERSION_CONFLICT"}},409);
      return createNoStoreJsonResponse({tenantId,record:updated.record,replayed:false},200);
    }
    if (feature === "f15") return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_REPORT" } }, 409);

    const { tenantId, actorId } = auth.principal;
    if (deps.resilience?.isDegraded(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "CIRCUIT_OPEN", message: `Circuit breaker open for ${meta.featureId}` } },
        503
      );
    }
    if (deps.resilience && !deps.resilience.consumeRateLimit(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "RATE_LIMITED", message: "Tenant rate limit exceeded" } },
        429
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
        400
      );
    }

    const parsed = Batch3PatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid patch body",
          },
        },
        400
      );
    }

    const updated = await deps.repo.updateWithOptimisticLock(feature, {
      tenantId,
      id: parsed.data.id,
      expectedVersion: parsed.data.expectedVersion,
      status: parsed.data.status,
      payloadPatch: parsed.data.payloadPatch,
    });

    if (!updated.ok) {
      return createNoStoreJsonResponse(
        {
          error: {
            code: updated.reason === "version_conflict" ? "OPTIMISTIC_LOCK_CONFLICT" : "NOT_FOUND",
            message:
              updated.reason === "version_conflict"
                ? "Record version mismatch; refresh and retry"
                : "Record not found for tenant",
          },
        },
        updated.reason === "version_conflict" ? 409 : 404
      );
    }

    const latencyMs = measureLatencyMs(startMs);
    await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "PATCH",
      unitsConsumed: 1,
      latencyMs,
      recordId: updated.record.id,
    });

    const cloudEvent = buildBatch3CloudEvent(feature, tenantId, updated.record.id, {
      status: updated.record.status,
      version: updated.record.version,
    });

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        tenantId,
        latencyMs,
        record: updated.record,
        cloudEvent,
      },
      200
    );
  }

  async function DELETE(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: "admin",
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;
    if (feature==="f11") return createNoStoreJsonResponse({error:{code:"IMMUTABLE_WINDOW"}},409);
    if (feature === "f15") return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_REPORT" } }, 409);

    const { tenantId, actorId } = auth.principal;
    if (deps.resilience?.isDegraded(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "CIRCUIT_OPEN", message: `Circuit breaker open for ${meta.featureId}` } },
        503
      );
    }
    if (deps.resilience && !deps.resilience.consumeRateLimit(tenantId)) {
      return createNoStoreJsonResponse(
        { error: { code: "RATE_LIMITED", message: "Tenant rate limit exceeded" } },
        429
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
        400
      );
    }

    const parsed = Batch3DeleteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid delete payload",
          },
        },
        400
      );
    }

    const deleted = await deps.repo.deleteById(feature, tenantId, parsed.data.id);
    if (!deleted) {
      return createNoStoreJsonResponse(
        { error: { code: "NOT_FOUND", message: "Record not found for tenant" } },
        404
      );
    }

    const latencyMs = measureLatencyMs(startMs);
    await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "DELETE",
      unitsConsumed: 1,
      latencyMs,
      recordId: parsed.data.id,
    });

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        tenantId,
        deletedId: parsed.data.id,
        usageRefunded: false,
        latencyMs,
      },
      200
    );
  }

  function withPersistenceGuard(
    handler: (request: Request) => Promise<Response>
  ): (request: Request) => Promise<Response> {
    return async (request: Request): Promise<Response> => {
      try {
        return await handler(request);
      } catch (err) {
        const deps = await getDeps();
        const tenantKey = workspaceForFailure(request);
        if (tenantKey) deps.resilience?.recordFailure(tenantKey);
        return createNoStoreJsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message:
                err instanceof Error ? err.message : "Database operation failed",
            },
          },
          503
        );
      }
    };
  }

  return {
    GET: withPersistenceGuard(GET),
    POST: withPersistenceGuard(POST),
    PATCH: withPersistenceGuard(PATCH),
    DELETE: withPersistenceGuard(DELETE),
  };
}
