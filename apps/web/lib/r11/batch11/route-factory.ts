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
  BATCH11_FEATURES,
  Batch11DeleteSchema,
  Batch11PatchSchema,
  type Batch11ResilienceController,
  buildBatch11CloudEvent,
  buildBatch11SseStream,
  evaluateHybridBurstHandoff,
  evaluateMidflightSteer,
  evaluateTerminalMuxSession,
  evaluateWarRoomSession,
  evaluateZeroTrustSecretBroker,
  F51CreateSchema,
  F52CreateSchema,
  F53CreateSchema,
  F54CreateSchema,
  F55CreateSchema,
} from "./domain";
import { PgBatch11Repository, type Batch11FeatureKey } from "./repository";

export interface Batch11HandlerDeps {
  readonly repo: PgBatch11Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch11ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch11HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch11Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch11FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f51") {
    const parsed = F51CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F51 payload",
      };
    }
    const pty = evaluateTerminalMuxSession(parsed.data);
    return {
      ok: true,
      status: pty.backpressureActive
        ? "backpressure_throttled"
        : pty.slaMet
          ? "mux_streaming"
          : "rtt_sla_watch",
      payload: {
        sessionId: parsed.data.sessionId,
        agentId: parsed.data.agentId,
        paneMode: parsed.data.paneMode,
        redactedSample: pty.redactedSample,
        redactionCount: pty.redactionCount,
        stdoutDigest: pty.stdoutDigest,
        ptyRttMs: parsed.data.ptyRttMs,
        backpressureActive: pty.backpressureActive,
        droppedBytes: pty.droppedBytes,
        slaMet: pty.slaMet,
      },
    };
  }

  if (feature === "f52") {
    const parsed = F52CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F52 payload",
      };
    }
    const steer = evaluateMidflightSteer(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: steer.slaMet
        ? steer.injectMode === "atomic_boundary_queued"
          ? "boundary_queued"
          : "steer_injected"
        : "inject_sla_watch",
      payload: {
        runId: parsed.data.runId,
        actorId: parsed.data.actorId,
        stepBoundaryId: parsed.data.stepBoundaryId,
        injectMode: steer.injectMode,
        instructionDigest: steer.instructionDigest,
        auditAttestation: steer.auditAttestation,
        injectLatencyMs: parsed.data.injectLatencyMs,
        slaMet: steer.slaMet,
      },
    };
  }

  if (feature === "f53") {
    const parsed = F53CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F53 payload",
      };
    }
    const warRoom = evaluateWarRoomSession(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: !warRoom.driverLockValid
        ? "driver_lock_rejected"
        : warRoom.slaMet
          ? "war_room_active"
          : "mttr_sla_watch",
      payload: {
        incidentId: parsed.data.incidentId,
        severity: parsed.data.severity,
        driverActorId: parsed.data.driverActorId,
        driverLockValid: warRoom.driverLockValid,
        driverLockToken: warRoom.driverLockToken,
        wormLogDigest: warRoom.wormLogDigest,
        mttrReductionPercent: warRoom.mttrReductionPercent,
        slaMet: warRoom.slaMet,
      },
    };
  }

  if (feature === "f54") {
    const parsed = F54CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F54 payload",
      };
    }
    const burst = evaluateHybridBurstHandoff(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: burst.slaMet ? "cloud_burst_active" : "handoff_sla_watch",
      payload: {
        daemonId: parsed.data.daemonId,
        repoBranch: parsed.data.repoBranch,
        commitSha: parsed.data.commitSha,
        targetCloudRegion: parsed.data.targetCloudRegion,
        autoStashApplied: burst.autoStashApplied,
        patchDigest: burst.patchDigest,
        bundlePlaintextSha256: burst.bundlePlaintextSha256,
        encryptedBundleCiphertext: burst.encryptedBundleCiphertext,
        handoffLatencyMs: parsed.data.handoffLatencyMs,
        slaMet: burst.slaMet,
      },
    };
  }

  const parsed = F55CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F55 payload",
    };
  }
  const broker = evaluateZeroTrustSecretBroker(parsed.data, tenantId, signingSecret);
  return {
    ok: true,
    status: !broker.allowlistCompliant
      ? "host_secret_blocked"
      : !broker.ttlCompliant
        ? "ttl_policy_rejected"
        : "ephemeral_token_issued",
    payload: {
      sandboxId: parsed.data.sandboxId,
      toolName: parsed.data.toolName,
      blockedPaths: broker.blockedPaths,
      hostSecretReads: broker.hostSecretReads,
      allowlistCompliant: broker.allowlistCompliant,
      ttlCompliant: broker.ttlCompliant,
      ephemeralTokenSignature: broker.ephemeralTokenSignature,
      expiresAt: broker.expiresAt,
      slaMet: broker.slaMet,
    },
  };
}

export function createBatch11RouteHandlers(
  feature: Batch11FeatureKey,
  injectedDeps?: Batch11HandlerDeps
) {
  if (injectedDeps) return makeHandlers(feature, injectedDeps);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch11FeatureKey, injectedDeps?: Batch11HandlerDeps) {
  const spec = BATCH11_FEATURES[feature];

  async function getDeps(): Promise<Batch11HandlerDeps> {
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

  function checkResilience(deps: Batch11HandlerDeps, tenantId: string): Response | null {
    const rate = deps.resilience?.consumeRateLimit(tenantId);
    if (rate && !rate.allowed) {
      return createNoStoreJsonResponse(
        { error: "RATE_LIMITED", message: "Per-tenant rate limit exceeded." },
        429
      );
    }
    if (deps.resilience?.isCircuitOpen(tenantId)) {
      return createNoStoreJsonResponse(
        { error: "CIRCUIT_OPEN", message: "Tenant circuit breaker is open." },
        503
      );
    }
    return null;
  }

  async function GET(request: Request): Promise<Response> {
    const startMs = performance.now();
    const { deps, auth } = await authenticate(request, "viewer");
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

    try {
      const records = await deps.repo.listByTenant(feature, auth.principal.tenantId);
      deps.resilience?.recordSuccess(auth.principal.tenantId);
      const latencyMs = measureLatencyMs(startMs);
      const accept = request.headers.get("accept") ?? "";
      if (accept.includes("text/event-stream")) {
        const events = records.map((rec) =>
          buildBatch11CloudEvent({
            id: randomUUID(),
            feature,
            tenantId: auth.principal.tenantId,
            recordId: rec.id,
            action: "updated",
            data: { status: rec.status, version: rec.version, payload: rec.payload },
          })
        );
        return buildBatch11SseStream(feature, events);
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
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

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

      const cloudEvent = buildBatch11CloudEvent({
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
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    const parsed = Batch11PatchSchema.safeParse(rawBody);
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
          { error: "VERSION_CONFLICT", message: "Optimistic locking version mismatch." },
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

      const cloudEvent = buildBatch11CloudEvent({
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
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    const parsed = Batch11DeleteSchema.safeParse(rawBody);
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
