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
  BATCH8_FEATURES,
  Batch8DeleteSchema,
  Batch8PatchSchema,
  type Batch8ResilienceController,
  buildBatch8CloudEvent,
  buildBatch8SseStream,
  evaluatePlatformIntegrationWave,
  evaluateStandaloneWebProfile,
  F36CreateSchema,
  F37CreateSchema,
  F38CreateSchema,
  F39CreateSchema,
  F40CreateSchema,
  negotiateFederationHandshake,
  planGeoReplicationShard,
  signDesktopRuntimeManifest,
} from "./domain";
import { PgBatch8Repository, type Batch8FeatureKey } from "./repository";

export interface Batch8HandlerDeps {
  readonly repo: PgBatch8Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch8ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch8HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch8Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch8FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f36") {
    const parsed = F36CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F36 payload",
      };
    }
    const geo = planGeoReplicationShard(parsed.data, tenantId);
    return {
      ok: true,
      status: geo.slaMet ? "replicated_active" : "high_ttfb",
      payload: {
        homeRegion: parsed.data.homeRegion,
        activeRegions: geo.activeRegions,
        geoDnsPolicy: parsed.data.geoDnsPolicy,
        shardKey: geo.shardKey,
        topologyDigest: geo.topologyDigest,
        p95TtfbMs: parsed.data.p95TtfbMs,
        slaMet: geo.slaMet,
      },
    };
  }

  if (feature === "f37") {
    const parsed = F37CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F37 payload",
      };
    }
    const fed = negotiateFederationHandshake(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: fed.slaMet ? "federated" : "negotiation_degraded",
      payload: {
        partnerOrgId: parsed.data.partnerOrgId,
        negotiatedCapabilities: fed.negotiatedCapabilities,
        handshakeToken: fed.handshakeToken,
        negotiationMs: parsed.data.negotiationMs,
        slaMet: fed.slaMet,
      },
    };
  }

  if (feature === "f38") {
    const parsed = F38CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F38 payload",
      };
    }
    const web = evaluateStandaloneWebProfile(parsed.data);
    return {
      ok: true,
      status: web.slaMet ? "l1_ready" : "incomplete_routes",
      payload: {
        appVersion: parsed.data.appVersion,
        wcagLevel: parsed.data.wcagLevel,
        missingRoutes: web.missingRoutes,
        allCoreRoutesPresent: web.allCoreRoutesPresent,
        accessibilityCompliant: web.accessibilityCompliant,
        profileDigest: web.profileDigest,
        slaMet: web.slaMet,
      },
    };
  }

  if (feature === "f39") {
    const parsed = F39CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F39 payload",
      };
    }
    const desktop = signDesktopRuntimeManifest(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: desktop.slaMet ? "signed_offline_ready" : "requires_sync",
      payload: {
        targetOs: parsed.data.targetOs,
        appVersion: parsed.data.appVersion,
        sqliteCrdtRevision: parsed.data.sqliteCrdtRevision,
        keychainProvider: parsed.data.keychainProvider,
        airGappedEnabled: parsed.data.airGappedEnabled,
        deltaCheckpointHash: desktop.deltaCheckpointHash,
        updaterSignature: desktop.updaterSignature,
        slaMet: desktop.slaMet,
      },
    };
  }

  const parsed = F40CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F40 payload",
    };
  }
  const wave = evaluatePlatformIntegrationWave(parsed.data);
  return {
    ok: true,
    status: wave.slaMet ? "wave2_verified" : "partial_integration",
    payload: {
      integrationWave: parsed.data.integrationWave,
      participatingRepos: parsed.data.participatingRepos,
      missingRepos: wave.missingRepos,
      allReposIntegrated: wave.allReposIntegrated,
      standaloneVerified: parsed.data.standaloneVerified,
      integrationDigest: wave.integrationDigest,
      slaMet: wave.slaMet,
    },
  };
}

export function createBatch8RouteHandlers(
  feature: Batch8FeatureKey,
  injectedDeps?: Batch8HandlerDeps
) {
  if (injectedDeps) return makeHandlers(feature, injectedDeps);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch8FeatureKey, injectedDeps?: Batch8HandlerDeps) {
  const spec = BATCH8_FEATURES[feature];

  async function getDeps(): Promise<Batch8HandlerDeps> {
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
          buildBatch8CloudEvent({
            id: randomUUID(),
            feature,
            tenantId: auth.principal.tenantId,
            recordId: rec.id,
            action: "updated",
            data: { status: rec.status, version: rec.version, payload: rec.payload },
          })
        );
        return buildBatch8SseStream(feature, events);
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

      const cloudEvent = buildBatch8CloudEvent({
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

    const parsed = Batch8PatchSchema.safeParse(rawBody);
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

      const cloudEvent = buildBatch8CloudEvent({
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

    const parsed = Batch8DeleteSchema.safeParse(rawBody);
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
