import { assignSignedFlag } from "./r16";
import { evaluateRollout } from "./rollout";
import { withR11Runtime } from "../runtime";
import { randomUUID } from "node:crypto";
import {
  createNoStoreJsonResponse,
  createPgAuthLookup,
  enforceR11AuthGuard,
  workspaceForFailure,
  type AuthLookupPort,
} from "../auth-guard";
import { edgeSummaryStore } from "../admission";
import { EdgeSummaries, edgePolicy } from "./edge";
import { canonicalChecksum, getValidatedSigningSecret } from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  BATCH5_FEATURES,
  Batch5DeleteSchema,
  Batch5PatchSchema,
  type Batch5ResilienceController,
  buildBatch5CloudEvent,
  buildBatch5SseStream,
  evaluateEdgePerfBenchmark,
  evaluateFeatureFlagBucket,
  EdgePatchSchema,
  EdgeDeleteSchema,
  F21CreateSchema,
  F22CreateSchema,
  F23CreateSchema,
  F24CreateSchema,
  F25CreateSchema,
  mergeCrdtStateVectors,
  mintSignedBiEmbedToken,
  renderDeterministicReportAst,
} from "./domain";
import { PgBatch5Repository, type Batch5FeatureKey } from "./repository";

export interface Batch5HandlerDeps {
  readonly edge?: EdgeSummaries;
  readonly repo: PgBatch5Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch5ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch5HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    edge: new EdgeSummaries(db, edgeSummaryStore, getValidatedSigningSecret()),
    repo: new PgBatch5Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch5FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f21") {
    const parsed = F21CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F21 payload",
      };
    }
    const perf = evaluateEdgePerfBenchmark(parsed.data);
    return {
      ok: true,
      status: perf.targetMet ? "target_met" : "needs_tuning",
      payload: {
        inputChecksum: canonicalChecksum(parsed.data),
        benchmarkName: parsed.data.benchmarkName,
        p95BaselineMs: parsed.data.p95BaselineMs,
        p95OptimizedMs: parsed.data.p95OptimizedMs,
        reductionPercent: perf.reductionPercent,
        cacheHitRatio: perf.cacheHitRatio,
        targetMet: perf.targetMet,
      },
    };
  }

  if (feature === "f22") {
    const parsed = F22CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F22 payload",
      };
    }
    const merged = mergeCrdtStateVectors(parsed.data.localClock, parsed.data.remoteClock);
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        documentId: parsed.data.documentId,
        activeEditors: parsed.data.activeEditors,
        mergedClock: merged.mergedClock,
        snapshotDigest: merged.snapshotDigest,
      },
    };
  }

  if (feature === "f23") {
    const parsed = F23CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F23 payload",
      };
    }
    const minted = mintSignedBiEmbedToken(
      {
        tenantId,
        dashboardId: parsed.data.dashboardId,
        viewerScope: parsed.data.viewerScope,
        ttlSeconds: parsed.data.ttlSeconds,
      },
      signingSecret
    );
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        dashboardId: parsed.data.dashboardId,
        viewerScope: parsed.data.viewerScope,
        ttlSeconds: parsed.data.ttlSeconds,
        expiresAtIso: minted.expiresAtIso,
        embedToken: minted.token,
        tokenFingerprint: minted.tokenFingerprint,
      },
    };
  }

  if (feature === "f24") {
    const parsed = F24CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F24 payload",
      };
    }
    const rendered = renderDeterministicReportAst(parsed.data);
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        reportTitle: parsed.data.reportTitle,
        brandName: parsed.data.brandName,
        sectionCount: rendered.sectionCount,
        renderDigest: rendered.renderDigest,
        htmlLength: rendered.htmlMarkup.length,
        htmlMarkup: rendered.htmlMarkup,
      },
    };
  }

  const parsed = F25CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F25 payload",
    };
  }
  const disabled = parsed.data.status === "disabled";
  const flag = parsed.data.algorithm === "murmur3"
    ? evaluateRollout({ tenantId, ...parsed.data, disabled })
    : evaluateFeatureFlagBucket({
        tenantId,
        flagKey: parsed.data.flagKey,
        subjectKey: parsed.data.subjectKey,
        rolloutPercent: disabled ? 0 : parsed.data.rolloutPercent,
        variants: parsed.data.variants,
      });
  return {
    ok: true,
    status: flag.enabled ? "assigned" : "disabled",
    payload: {
      flagKey: parsed.data.flagKey,
      subjectKey: parsed.data.subjectKey,
      rolloutPercent: parsed.data.rolloutPercent,
      algorithm: parsed.data.algorithm,
      inputChecksum: canonicalChecksum(parsed.data),
      bucket: flag.bucket,
      enabled: flag.enabled,
      assignedVariant: flag.assignedVariant,
    },
  };
}

export function createBatch5RouteHandlers(
  feature: Batch5FeatureKey,
  depsOverride?: Batch5HandlerDeps
) {
  if (depsOverride) return makeHandlers(feature, depsOverride);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch5FeatureKey, depsOverride?: Batch5HandlerDeps) {
  const meta = BATCH5_FEATURES[feature];

  async function getDeps(): Promise<Batch5HandlerDeps> {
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

    const edge = feature === "f21" ? await deps.edge?.read(tenantId, edgePolicy(request)) : undefined;
    const records = await deps.repo.listByTenant(feature, tenantId);
    const latencyMs = measureLatencyMs(startMs);
    await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "GET",
      unitsConsumed: 1,
      latencyMs,
      recordId: null,
    });

    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/event-stream")) {
      return buildBatch5SseStream(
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
        edge,
        degradedMode: edge?.cache === "fallback" || (deps.resilience?.isDegraded(tenantId) ?? false),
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
      targetTenantId: new URL(request.url).searchParams.get("tenantId") ?? undefined,
      requiredRole: "member",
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
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
        400
      );
    }

    if (feature === "f25") {
      if (rawBody && typeof rawBody === "object" && "schemaVersion" in rawBody) {
        return assignSignedFlag(request, rawBody, tenantId, actorId, deps.repo);
      }
      if (request.headers.get("idempotency-key")?.trim().startsWith("r16/")) {
        return createNoStoreJsonResponse({ error: { code: "RESERVED_KEY" } }, 400);
      }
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

    const { record, replayed } = await deps.repo.create(feature, {
      tenantId,
      idempotencyKey,
      status: isDegraded ? "degraded" : computed.status,
      payload: {
        ...computed.payload,
        ...(isDegraded ? { fallbackMode: "deterministic-ses2" } : {}),
      },
    });

    if ((feature === "f21" || feature === "f25") && replayed && record.payload.inputChecksum !== computed.payload.inputChecksum) {
      return createNoStoreJsonResponse({ error: { code: "KEY_CONFLICT" } }, 409);
    }
    if (feature === "f21" && !replayed) await deps.edge?.invalidate(tenantId);
    const latencyMs = measureLatencyMs(startMs);
    if ((feature !== "f21" && feature !== "f25") || !replayed) await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "POST",
      unitsConsumed: replayed ? 0 : 1,
      latencyMs,
      recordId: record.id,
    });

    const cloudEvent = buildBatch5CloudEvent(feature, tenantId, record.id, {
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
      targetTenantId: new URL(request.url).searchParams.get("tenantId") ?? undefined,
      requiredRole: "member",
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
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
        400
      );
    }

    const parsed = (feature === "f21" ? EdgePatchSchema : Batch5PatchSchema).safeParse(rawBody);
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

    if (feature === "f21") await deps.edge?.invalidate(tenantId);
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

    const cloudEvent = buildBatch5CloudEvent(feature, tenantId, updated.record.id, {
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
      targetTenantId: new URL(request.url).searchParams.get("tenantId") ?? undefined,
      requiredRole: "admin",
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
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
        400
      );
    }

    const parsed = Batch5DeleteSchema.safeParse(rawBody);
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

    if (feature === "f21") {
      const deletion = EdgeDeleteSchema.safeParse(rawBody);
      if (!deletion.success) return createNoStoreJsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);
      if (!await deps.repo.deleteBenchmark(tenantId, deletion.data.id, deletion.data.expectedVersion)) {
        return createNoStoreJsonResponse({ error: { code: "OPTIMISTIC_LOCK_CONFLICT" } }, 409);
      }
      await deps.edge?.invalidate(tenantId);
    } else if (!await deps.repo.deleteById(feature, tenantId, parsed.data.id)) {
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
      } catch {
        const deps = await getDeps();
        const tenantKey = workspaceForFailure(request);
        if (tenantKey) deps.resilience?.recordFailure(tenantKey);
        return createNoStoreJsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message:
                "Database operation failed",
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
