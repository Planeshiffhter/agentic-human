import { pairSession } from "./pair-session";
import { withR11Runtime } from "../runtime";
import { randomUUID } from "node:crypto";
import {
  createNoStoreJsonResponse,
  createPgAuthLookup,
  enforceR11AuthGuard,
  workspaceForFailure,
  type AuthLookupPort,
} from "../auth-guard";
import {
  isolationCreate, isolationDelete, isolationDownload, isolationExport,
  isolationPatch, verifyIsolation,
} from "./workspace-isolation";
import { canonicalChecksum, getValidatedSigningSecret } from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  BATCH2_FEATURES,
  Batch2DeleteSchema,
  Batch2PatchSchema,
  type Batch2ResilienceController,
  buildBatch2CloudEvent,
  buildBatch2SseStream,
  computeDeterministicBackoffMs,
  computeReciprocalRankFusion,
  evaluateRebacAuthorization,
  F06CreateSchema,
  F07CreateSchema,
  F09CreateSchema,
  F10CreateSchema,
  scanAndRedactDlp,
  sealVoiceSessionToken,
  selectParetoRoute,
  signRebacOutboxReplay,
  validateIsolateCapabilities,
} from "./domain";
import { PgBatch2Repository, type Batch2FeatureKey } from "./repository";

export interface Batch2HandlerDeps {
  readonly repo: PgBatch2Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch2ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch2HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch2Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch2FeatureKey,
  rawBody: unknown,
  tenantId: string,
  idempotencyKey: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400 | 422; readonly code: string; readonly message: string } {
  if (feature === "f06") {
    const parsed = F06CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F06 payload",
      };
    }
    const { ranked, preFilterMatchedCount } = computeReciprocalRankFusion(
      parsed.data.rankedLists,
      parsed.data.preFilterBitmaps
    );
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        sourceRepo: parsed.data.sourceRepo,
        targetRepo: parsed.data.targetRepo,
        queryText: parsed.data.queryText,
        memoryBudgetMb: parsed.data.memoryBudgetMb,
        spillToDiskEnabled: parsed.data.memoryBudgetMb > 256,
        preFilterMatchedCount,
        rrfResults: ranked,
      },
    };
  }

  if (feature === "f07") {
    const parsed = F07CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F07 payload",
      };
    }
    const backoffMs = computeDeterministicBackoffMs(
      parsed.data.retryAttempt,
      parsed.data.baseBackoffMs,
      parsed.data.maxBackoffMs,
      `${tenantId}:${parsed.data.downstreamTarget}:${idempotencyKey}`
    );
    const sealed = sealVoiceSessionToken(parsed.data.rtcSessionToken, signingSecret);
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        sessionName: parsed.data.sessionName,
        downstreamTarget: parsed.data.downstreamTarget,
        mediaMode: parsed.data.mediaMode,
        retryAttempt: parsed.data.retryAttempt,
        nextBackoffMs: backoffMs,
        encryptedRtcSessionToken: sealed.encryptedToken,
        tokenFingerprint: sealed.tokenFingerprint,
      },
    };
  }

  if (feature === "f08") {
    const parsed = isolationCreate.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F08 payload",
      };
    }
    const capCheck = validateIsolateCapabilities(parsed.data.capabilities);
    if (!capCheck.ok) {
      return {
        ok: false,
        statusCode: 400,
        code: "FORBIDDEN_ISOLATE_CAPABILITY",
        message: `Forbidden host capabilities requested: ${capCheck.rejected.join(", ")}`,
      };
    }
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        isolateName: parsed.data.isolateName,
        runtimeKind: parsed.data.runtimeKind,
        abiVersion: parsed.data.abiVersion,
        capabilities: parsed.data.capabilities,
        cpuQuotaMs: parsed.data.cpuQuotaMs,
        memoryLimitMb: parsed.data.memoryLimitMb,
        lifecycleStage: parsed.data.lifecycleStage,
      },
    };
  }

  if (feature === "f09") {
    const parsed = F09CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F09 payload",
      };
    }
    const rebac = evaluateRebacAuthorization(
      parsed.data.subject,
      parsed.data.relation,
      parsed.data.object,
      parsed.data.tuples
    );
    const outboxEventId = parsed.data.outboxEventId ?? randomUUID();
    const outboxSignature = signRebacOutboxReplay(
      tenantId,
      outboxEventId,
      rebac.allowed,
      signingSecret
    );
    return {
      ok: true,
      status: rebac.allowed ? "verified" : "blocked",
      payload: {
        subject: parsed.data.subject,
        relation: parsed.data.relation,
        object: parsed.data.object,
        allowed: rebac.allowed,
        hops: rebac.hops,
        outboxEventId,
        outboxSignature,
      },
    };
  }

  const parsed = F10CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F10 payload",
    };
  }
  const dlp = scanAndRedactDlp(parsed.data.promptText);
  if (parsed.data.dlpMode === "block" && dlp.findings.length > 0) {
    return {
      ok: false,
      statusCode: 400,
      code: "DLP_POLICY_BLOCKED",
      message: `Sensitive content detected (${dlp.findings.map((f) => f.category).join(", ")})`,
    };
  }
  const route = selectParetoRoute(parsed.data.candidates, parsed.data.weights);
  return {
    ok: true,
    status: parsed.data.status,
    payload: {
      redactedPrompt: dlp.redactedText,
      dlpFindingsCount: dlp.findings.length,
      dlpFindings: dlp.findings,
      selectedModelId: route.selected.modelId,
      selectedCostPer1kUsd: route.selected.costPer1kTokensUsd,
      selectedExpectedLatencyMs: route.selected.expectedLatencyMs,
      selectedQualityScore: route.selected.qualityScore,
      paretoFrontier: route.paretoFrontier,
      utilityScore: route.utilityScore,
    },
  };
}

export function createBatch2RouteHandlers(
  feature: Batch2FeatureKey,
  depsOverride?: Batch2HandlerDeps
) {
  if (depsOverride) return makeHandlers(feature, depsOverride);
  const standard = makeHandlers(feature);
  if (feature !== "f07") return withR11Runtime(feature, standard);
  const pair = (request: Request) => new URL(request.url).searchParams.get("pair") === "1";
  return withR11Runtime(feature, {
    ...standard,
    GET: (request) => pair(request) ? pairSession(request) : standard.GET(request),
    POST: (request) => pair(request) ? pairSession(request) : standard.POST(request),
  });
}

function makeHandlers(feature: Batch2FeatureKey, depsOverride?: Batch2HandlerDeps) {
  const meta = BATCH2_FEATURES[feature];

  async function getDeps(): Promise<Batch2HandlerDeps> {
    if (depsOverride) return depsOverride;
    return resolveDefaultDeps();
  }

  const denied = (status: number, code: string) =>
    createNoStoreJsonResponse({ error: { code, message: "Workspace operation refused" } }, status);

  async function GET(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    const url = new URL(request.url);
    const targetTenantId = url.searchParams.get("tenantId") ?? undefined;
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: feature === "f08" && url.searchParams.has("export") ? "member" : "viewer",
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

    if (feature === "f08" && url.searchParams.has("export")) {
      const params = isolationDownload.safeParse({
        export: url.searchParams.get("export"), version: url.searchParams.get("version"),
      });
      if (!params.success || ["version", "export"].some(k => url.searchParams.getAll(k).length !== 1))
        return denied(400, "INVALID_EXPORT");
      const row = await deps.repo.isolationById(tenantId, params.data.export);
      if (!row) return denied(403, "EXPORT_DENIED");
      const result = isolationExport(row, tenantId, params.data.version, deps.signingSecret);
      if (result.error !== undefined) return denied(result.status, result.error);
      await deps.repo.appendUsageLedger({
        actorId, tenantId, featureId: meta.featureId, operation: "GET", unitsConsumed: 1,
        latencyMs: measureLatencyMs(startMs), recordId: row.id,
      });
      return new Response(result.text, { headers: {
        "content-type": "application/json", "cache-control": "private, no-store",
        "content-disposition": 'attachment; filename="isolation-' + row.id + '.json"',
        "x-content-type-options": "nosniff",
      } });
    }
    const records = await deps.repo.listByTenant(feature, tenantId);
    if (feature === "f08" && records.some(row => !verifyIsolation(row, tenantId)))
      return denied(409, "INVALID_STATE");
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
      return buildBatch2SseStream(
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

    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() ||
      `auto-${randomUUID()}`;

    if (feature === "f07" && idempotencyKey.startsWith("pair/")) {
      return createNoStoreJsonResponse({error:{code:"RESERVED_KEY"}},400);
    }
    const computed = computeEnrichedPayload(
      feature,
      rawBody,
      tenantId,
      idempotencyKey,
      deps.signingSecret
    );
    if (!computed.ok) {
      return createNoStoreJsonResponse(
        { error: { code: computed.code, message: computed.message } },
        computed.statusCode
      );
    }

    if (feature === "f08") {
      const previous = await deps.repo.findByIdempotencyKey(feature, tenantId, idempotencyKey);
      if (previous && (!verifyIsolation(previous, tenantId) ||
          previous.payload.initialStatus !== computed.status ||
          canonicalChecksum(previous.payload) !== canonicalChecksum({ ...computed.payload, initialStatus: computed.status })))
        return denied(409, "IDEMPOTENCY_CONFLICT");
    }
    const degradedScope =
      feature === "f07" && typeof computed.payload.downstreamTarget === "string"
        ? `${tenantId}:${computed.payload.downstreamTarget}`
        : tenantId;
    const isDegraded = deps.resilience?.isDegraded(degradedScope) ?? false;

    const { record, replayed } = await deps.repo.create(feature, {
      tenantId,
      idempotencyKey,
      status: isDegraded ? "degraded" : computed.status,
      payload: {
        ...computed.payload,
        ...(feature === "f08" ? { initialStatus: computed.status } : {}),
        ...(isDegraded ? { fallbackMode: "deterministic-ses2" } : {}),
      },
    });

    const latencyMs = measureLatencyMs(startMs);
    if (feature !== "f08" || !replayed) await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "POST",
      unitsConsumed: replayed ? 0 : 1,
      latencyMs,
      recordId: record.id,
    });

    const cloudEvent = buildBatch2CloudEvent(feature, tenantId, record.id, {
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

    const parsed = (feature === "f08" ? isolationPatch : Batch2PatchSchema).safeParse(rawBody);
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

    if (feature === "f08") {
      const row = await deps.repo.isolationById(tenantId, parsed.data.id);
      if (!row) return denied(403, "TENANT_MISMATCH");
      if (!verifyIsolation(row, tenantId)) return denied(409, "INVALID_STATE");
    }
    const updated = await deps.repo.updateWithOptimisticLock(feature, {
      tenantId,
      id: parsed.data.id,
      expectedVersion: parsed.data.expectedVersion,
      status: parsed.data.status,
      payloadPatch: parsed.data.payloadPatch,
    });

    if (!updated.ok) {
      const code = updated.reason === "version_conflict" ? 409 : 404;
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
        code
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

    const cloudEvent = buildBatch2CloudEvent(feature, tenantId, updated.record.id, {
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

    const parsed = Batch2DeleteSchema.safeParse(rawBody);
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

    if (feature === "f08") {
      const input = isolationDelete.safeParse(rawBody);
      if (!input.success) return denied(400, "INVALID_DELETE");
      const row = await deps.repo.isolationById(tenantId, input.data.id);
      if (!row) return denied(403, "TENANT_MISMATCH");
      if (row.version !== input.data.expectedVersion || !verifyIsolation(row, tenantId))
        return denied(409, "INVALID_STATE");
    }
    const deleted = await deps.repo.deleteById(feature, tenantId, parsed.data.id);
    if (!deleted) {
      return createNoStoreJsonResponse(
        { error: { code: "NOT_FOUND", message: "Record not found for tenant" } },
        404
      );
    }

    const latencyMs = measureLatencyMs(startMs);
    // Append-only ledger: deleting a record NEVER refunds previously consumed units.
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
        if (feature === "f08") {
          const headers = request.headers;
          const key = headers.get("x-api-key");
          const bearer = headers.get("authorization");
          const cookies = headers.get("cookie") ?? "";
          if ((key && bearer) || ((key || bearer) && /(?:^|;\s*)multica_(auth|session)=/.test(cookies)))
            return denied(403, "AMBIGUOUS_CREDENTIALS");
          const targets = new URL(request.url).searchParams.getAll("tenantId");
          if (targets.length > 1 || (targets.length && targets[0] !== headers.get("x-workspace-id")))
            return denied(403, "TENANT_MISMATCH");
          if (request.method === "POST" && !headers.get("idempotency-key")?.trim())
            return denied(400, "IDEMPOTENCY_KEY_REQUIRED");
        }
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
