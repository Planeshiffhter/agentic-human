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
  BATCH7_FEATURES,
  Batch7DeleteSchema,
  Batch7PatchSchema,
  type Batch7ResilienceController,
  buildBatch7CloudEvent,
  buildBatch7SseStream,
  compileI18nRegionalPack,
  evaluateAutonomousAgentRun,
  evaluateSandboxedPluginManifest,
  F31CreateSchema,
  F32CreateSchema,
  F33CreateSchema,
  F34CreateSchema,
  F35CreateSchema,
  reconcilePwaSyncCursor,
  signSovereignBundleManifest,
} from "./domain";
import { PgBatch7Repository, type Batch7FeatureKey } from "./repository";

export interface Batch7HandlerDeps {
  readonly repo: PgBatch7Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch7ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch7HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch7Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch7FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f31") {
    const parsed = F31CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F31 payload",
      };
    }
    const manifest = signSovereignBundleManifest(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: manifest.slaMet ? "reconciled" : "slow_boot",
      payload: {
        releaseTag: parsed.data.releaseTag,
        helmChartVersion: parsed.data.helmChartVersion,
        airGappedRegistry: parsed.data.airGappedRegistry,
        imageCount: manifest.imageCount,
        bundleDigest: manifest.bundleDigest,
        manifestSignature: manifest.manifestSignature,
        slaMet: manifest.slaMet,
      },
    };
  }

  if (feature === "f32") {
    const parsed = F32CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F32 payload",
      };
    }
    const evaluated = evaluateSandboxedPluginManifest(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: evaluated.sandboxApproved && evaluated.slaMet ? "sandbox_active" : "capability_restricted",
      payload: {
        pluginId: parsed.data.pluginId,
        hookEvent: parsed.data.hookEvent,
        grantedCapabilities: evaluated.grantedCapabilities,
        deniedCapabilities: evaluated.deniedCapabilities,
        sandboxApproved: evaluated.sandboxApproved,
        hookExecutionToken: evaluated.hookExecutionToken,
        slaMet: evaluated.slaMet,
      },
    };
  }

  if (feature === "f33") {
    const parsed = F33CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F33 payload",
      };
    }
    const pack = compileI18nRegionalPack(parsed.data);
    return {
      ok: true,
      status: pack.slaMet ? "compiled" : "over_budget",
      payload: {
        locale: parsed.data.locale,
        direction: pack.direction,
        regionCompliance: parsed.data.regionCompliance,
        messageCount: pack.messageCount,
        gzippedBytes: parsed.data.gzippedBytes,
        bundleChecksum: pack.bundleChecksum,
        slaMet: pack.slaMet,
      },
    };
  }

  if (feature === "f34") {
    const parsed = F34CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F34 payload",
      };
    }
    const sync = reconcilePwaSyncCursor(parsed.data, tenantId);
    return {
      ok: true,
      status: sync.slaMet ? "synced" : "pwa_below_sla",
      payload: {
        deviceId: parsed.data.deviceId,
        lastSyncCursor: parsed.data.lastSyncCursor,
        nextSyncCursor: sync.nextSyncCursor,
        queuedMutations: parsed.data.queuedMutations,
        offlineQueueDrained: sync.offlineQueueDrained,
        pushSubscriptionHash: sync.pushSubscriptionHash,
        lighthousePwaScore: parsed.data.lighthousePwaScore,
        slaMet: sync.slaMet,
      },
    };
  }

  const parsed = F35CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F35 payload",
    };
  }
  const run = evaluateAutonomousAgentRun(parsed.data);
  return {
    ok: true,
    status: run.boundedWithinSteps && run.withinTokenBudget && run.slaMet ? "completed_bounded" : "budget_clamped",
    payload: {
      objective: parsed.data.objective,
      maxSteps: parsed.data.maxSteps,
      executedStepCount: parsed.data.executedSteps.length,
      boundedWithinSteps: run.boundedWithinSteps,
      estimatedTokensUsed: run.estimatedTokensUsed,
      withinTokenBudget: run.withinTokenBudget,
      traceChecksum: run.traceChecksum,
      slaMet: run.slaMet,
    },
  };
}

export function createBatch7RouteHandlers(
  feature: Batch7FeatureKey,
  injectedDeps?: Batch7HandlerDeps
) {
  if (injectedDeps) return makeHandlers(feature, injectedDeps);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch7FeatureKey, injectedDeps?: Batch7HandlerDeps) {
  const spec = BATCH7_FEATURES[feature];

  async function getDeps(): Promise<Batch7HandlerDeps> {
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
          buildBatch7CloudEvent({
            id: randomUUID(),
            feature,
            tenantId: auth.principal.tenantId,
            recordId: rec.id,
            action: "updated",
            data: { status: rec.status, version: rec.version, payload: rec.payload },
          })
        );
        return buildBatch7SseStream(feature, events);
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

      const cloudEvent = buildBatch7CloudEvent({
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

    const parsed = Batch7PatchSchema.safeParse(rawBody);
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

      const cloudEvent = buildBatch7CloudEvent({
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

    const parsed = Batch7DeleteSchema.safeParse(rawBody);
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
