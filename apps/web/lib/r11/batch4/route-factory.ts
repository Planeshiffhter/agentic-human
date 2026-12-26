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
  BATCH4_FEATURES,
  Batch4DeleteSchema,
  Batch4PatchSchema,
  type Batch4ResilienceController,
  buildBatch4CloudEvent,
  buildBatch4SseStream,
  buildFrozenSdkGrant,
  computeOnboardingProgress,
  computeStoragePartitionPlan,
  evaluateBillingEntitlement,
  F16CreateSchema,
  F17CreateSchema,
  F18CreateSchema,
  F19CreateSchema,
  F20CreateSchema,
  sealVaultSecret,
} from "./domain";
import { PgBatch4Repository, type Batch4FeatureKey } from "./repository";

export interface Batch4HandlerDeps {
  readonly repo: PgBatch4Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch4ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch4HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch4Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch4FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f16") {
    const parsed = F16CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F16 payload",
      };
    }
    const grant = buildFrozenSdkGrant({
      tenantId,
      grantName: parsed.data.grantName,
      sdkLanguage: parsed.data.sdkLanguage,
      contractVersion: parsed.data.contractVersion,
      scopes: parsed.data.scopes,
    });
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        grantName: parsed.data.grantName,
        sdkLanguage: parsed.data.sdkLanguage,
        contractVersion: parsed.data.contractVersion,
        scopes: parsed.data.scopes,
        keyPrefix: grant.keyPrefix,
        lookupHash: grant.lookupHash,
        schemaChecksum: grant.schemaChecksum,
      },
    };
  }

  if (feature === "f17") {
    const parsed = F17CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F17 payload",
      };
    }
    const plan = computeStoragePartitionPlan({
      tenantId,
      tableName: parsed.data.tableName,
      bucketCount: parsed.data.bucketCount,
      periodMonth: parsed.data.periodMonth,
      backupObjectPrefix: parsed.data.backupObjectPrefix,
    });
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        tableName: parsed.data.tableName,
        periodMonth: parsed.data.periodMonth,
        retentionDays: parsed.data.retentionDays,
        hashBucket: plan.hashBucket,
        partitionName: plan.partitionName,
        backupManifestUri: plan.backupManifestUri,
        manifestChecksum: plan.manifestChecksum,
      },
    };
  }

  if (feature === "f18") {
    const parsed = F18CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F18 payload",
      };
    }
    const sealed = sealVaultSecret(parsed.data.secretPayload, signingSecret);
    return {
      ok: true,
      status: parsed.data.status,
      payload: {
        vaultLabel: parsed.data.vaultLabel,
        accessScope: parsed.data.accessScope,
        ciphertext: sealed.ciphertext,
        integritySha256: sealed.integritySha256,
        byteLength: sealed.byteLength,
        plaintextStored: false,
      },
    };
  }

  if (feature === "f19") {
    const parsed = F19CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F19 payload",
      };
    }
    const progress = computeOnboardingProgress(parsed.data.completedSteps, parsed.data.totalSteps);
    return {
      ok: true,
      status: progress.isComplete ? "completed" : "in_progress",
      payload: {
        templateName: parsed.data.templateName,
        sourceFormat: parsed.data.sourceFormat,
        importedItemCount: parsed.data.importedItemCount,
        uniqueCompleted: progress.uniqueCompleted,
        totalSteps: parsed.data.totalSteps,
        progressPercent: progress.progressPercent,
        isComplete: progress.isComplete,
      },
    };
  }

  const parsed = F20CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F20 payload",
    };
  }
  const ent = evaluateBillingEntitlement(parsed.data.planTier, parsed.data.usageUnits);
  return {
    ok: true,
    status: ent.status,
    payload: {
      planTier: parsed.data.planTier,
      billingPeriod: parsed.data.billingPeriod,
      seatCount: parsed.data.seatCount,
      usageUnits: parsed.data.usageUnits,
      includedUnits: ent.includedUnits,
      overageUnits: ent.overageUnits,
      estimatedOverageUsd: ent.estimatedOverageUsd,
    },
  };
}

export function createBatch4RouteHandlers(
  feature: Batch4FeatureKey,
  depsOverride?: Batch4HandlerDeps
) {
  if (depsOverride) return makeHandlers(feature, depsOverride);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch4FeatureKey, depsOverride?: Batch4HandlerDeps) {
  const meta = BATCH4_FEATURES[feature];

  async function getDeps(): Promise<Batch4HandlerDeps> {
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
      return buildBatch4SseStream(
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

    const latencyMs = measureLatencyMs(startMs);
    await deps.repo.appendUsageLedger({
      tenantId,
      featureId: meta.featureId,
      actorId,
      operation: "POST",
      unitsConsumed: replayed ? 0 : 1,
      latencyMs,
      recordId: record.id,
    });

    const cloudEvent = buildBatch4CloudEvent(feature, tenantId, record.id, {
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

    const parsed = Batch4PatchSchema.safeParse(rawBody);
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

    const cloudEvent = buildBatch4CloudEvent(feature, tenantId, updated.record.id, {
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

    const parsed = Batch4DeleteSchema.safeParse(rawBody);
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
