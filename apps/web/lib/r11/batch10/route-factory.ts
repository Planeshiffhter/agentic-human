import { withR11Runtime } from "../runtime";
import { randomUUID } from "node:crypto";
import {
  createNoStoreJsonResponse,
  createPgAuthLookup,
  enforceR11AuthGuard,
  type AuthLookupPort,
} from "../auth-guard";
import { cacheBody, downloadArtifact, metadata, validateCacheWrite } from "./cache";
import { getValidatedSigningSecret, sha256Hex } from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  attestInlineDiffHunk,
  attestYjsSpecCanvasOp,
  BATCH10_FEATURES,
  Batch10DeleteSchema,
  Batch10PatchSchema,
  type Batch10ResilienceController,
  buildBatch10CloudEvent,
  buildBatch10SseStream,
  decomposeTaskDag,
  evaluateHermeticBuildCache,
  F46CreateSchema,
  F47CreateSchema,
  F48CreateSchema,
  CacheDelete,
  CachePatch,
  F49CreateSchema,
  F50CreateSchema,
  provisionPreviewMesh,
} from "./domain";
import { PgBatch10Repository, type Batch10FeatureKey } from "./repository";

export interface Batch10HandlerDeps {
  readonly repo: PgBatch10Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: Batch10ResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch10HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch10Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function computeEnrichedPayload(
  feature: Batch10FeatureKey,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string
):
  | { readonly ok: true; readonly status: string; readonly payload: Record<string, unknown> }
  | { readonly ok: false; readonly statusCode: 400; readonly code: string; readonly message: string } {
  if (feature === "f46") {
    const parsed = F46CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F46 payload",
      };
    }
    const dag = decomposeTaskDag(parsed.data);
    return {
      ok: true,
      status: dag.slaMet ? "dag_ready" : "human_gate_required",
      payload: {
        epicId: parsed.data.epicId,
        nodeCount: parsed.data.nodes.length,
        hasCycle: dag.hasCycle,
        waveCount: dag.waveCount,
        overlappingPaths: dag.overlappingPaths,
        speedupFactor: dag.speedupFactor,
        dagDigest: dag.dagDigest,
        slaMet: dag.slaMet,
      },
    };
  }

  if (feature === "f47") {
    const parsed = F47CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F47 payload",
      };
    }
    const mesh = provisionPreviewMesh(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: mesh.slaMet ? "preview_live" : "boot_sla_watch",
      payload: {
        prNumber: parsed.data.prNumber,
        sandboxId: parsed.data.sandboxId,
        previewUrl: mesh.previewUrl,
        authGateSignature: mesh.authGateSignature,
        autoHibernateCompliant: mesh.autoHibernateCompliant,
        bootLatencyMs: parsed.data.bootLatencyMs,
        slaMet: mesh.slaMet,
      },
    };
  }

  if (feature === "f48") {
    const parsed = F48CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F48 payload",
      };
    }
    const cas = evaluateHermeticBuildCache(parsed.data, tenantId);
    if (!cas.contentHashVerified) {
      return { ok: false, statusCode: 400, code: "CONTENT_HASH_MISMATCH", message: "Verify the artifact bytes and SHA-256." };
    }
    return { ok: true, status: "verified", payload: { ...parsed.data, ...cas } };
  }

  if (feature === "f49") {
    const parsed = F49CreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return {
        ok: false,
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid R11-F49 payload",
      };
    }
    const op = attestYjsSpecCanvasOp(parsed.data, tenantId, signingSecret);
    return {
      ok: true,
      status: op.slaMet ? "canvas_synced" : "virtualization_watch",
      payload: {
        canvasId: parsed.data.canvasId,
        actorId: parsed.data.actorId,
        opSeq: parsed.data.opSeq,
        opSignature: op.opSignature,
        virtualizationRequired: op.virtualizationRequired,
        syncLatencyMs: parsed.data.syncLatencyMs,
        slaMet: op.slaMet,
      },
    };
  }

  const parsed = F50CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Invalid R11-F50 payload",
    };
  }
  const hunk = attestInlineDiffHunk(parsed.data, tenantId, signingSecret);
  return {
    ok: true,
    status: hunk.slaMet ? "hunk_attested" : "ast_rebase_required",
    payload: {
      prId: parsed.data.prId,
      filePath: parsed.data.filePath,
      hunkRange: parsed.data.hunkRange,
      coAuthorBlameSignature: hunk.coAuthorBlameSignature,
      rebaseAction: hunk.rebaseAction,
      polishReductionPercent: parsed.data.polishReductionPercent,
      slaMet: hunk.slaMet,
    },
  };
}

export function createBatch10RouteHandlers(
  feature: Batch10FeatureKey,
  injectedDeps?: Batch10HandlerDeps
) {
  if (injectedDeps) return makeHandlers(feature, injectedDeps);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch10FeatureKey, injectedDeps?: Batch10HandlerDeps) {
  const spec = BATCH10_FEATURES[feature];
  const cache = feature === "f48";

  async function getDeps(): Promise<Batch10HandlerDeps> {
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

  function checkResilience(deps: Batch10HandlerDeps, tenantId: string): Response | null {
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
    const { deps, auth } = await authenticate(request, cache ? "member" : "viewer");
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

    try {
      if (cache) {
        const file = await downloadArtifact(new URL(request.url).searchParams, deps.repo, auth.principal, startMs);
        if (file) return file;
      }
      const rows = await deps.repo.listByTenant(feature, auth.principal.tenantId);
      const records = cache ? rows.map(metadata) : rows;
      deps.resilience?.recordSuccess(auth.principal.tenantId);
      const latencyMs = measureLatencyMs(startMs);
      const accept = request.headers.get("accept") ?? "";
      if (accept.includes("text/event-stream")) {
        const events = records.map((rec) =>
          buildBatch10CloudEvent({
            id: randomUUID(),
            feature,
            tenantId: auth.principal.tenantId,
            recordId: rec.id,
            action: "updated",
            data: { status: rec.status, version: rec.version, payload: rec.payload },
          })
        );
        return buildBatch10SseStream(feature, events);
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
    const { deps, auth } = await authenticate(request, cache ? "admin" : "member");
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

    let rawBody: unknown;
    try {
      rawBody = cache ? await cacheBody(request, request.method === "POST" ? undefined : 4096) : await request.json();
      if (rawBody instanceof Response) return rawBody;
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

    const token = request.headers.get("idempotency-key")?.trim();
    if (cache && !token) return createNoStoreJsonResponse({ error: "IDEMPOTENCY_KEY_REQUIRED" }, 400);
    const idempotencyKey = cache ? String(computed.payload.casKey) : token || `auto-${randomUUID()}`;
    const operation = cache ? "cache_put." + sha256Hex(token ?? "") : "";

    try {
      const { record: stored, replayed } = await deps.repo.create(feature, {
        tenantId: auth.principal.tenantId,
        idempotencyKey,
        status: computed.status,
        payload: computed.payload,
      });
      if (cache) {
        const error = await validateCacheWrite(deps.repo, stored, operation, auth.principal.actorId, idempotencyKey);
        if (error) return error;
      }
      const record = cache ? metadata(stored) : stored;
      deps.resilience?.recordSuccess(auth.principal.tenantId);
      const latencyMs = measureLatencyMs(startMs);

      await deps.repo.recordUsageLedger({
        tenantId: auth.principal.tenantId,
        featureId: spec.featureId,
        actorId: auth.principal.actorId,
        operation: cache ? operation : replayed ? "create_replayed" : "create",
        unitsConsumed: replayed ? 0 : 1,
        latencyMs,
        recordId: record.id,
      });

      const cloudEvent = buildBatch10CloudEvent({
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
    const { deps, auth } = await authenticate(request, cache ? "admin" : "member");
    if (!auth.ok) return auth.response;
    const blocked = checkResilience(deps, auth.principal.tenantId);
    if (blocked) return blocked;

    let rawBody: unknown;
    try {
      rawBody = cache ? await cacheBody(request, request.method === "POST" ? undefined : 4096) : await request.json();
      if (rawBody instanceof Response) return rawBody;
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    if (cache && !CachePatch.safeParse(rawBody).success) {
      return createNoStoreJsonResponse({ error: "IMMUTABLE_ARTIFACT" }, 400);
    }
    const parsed = Batch10PatchSchema.safeParse(rawBody);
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

      const cloudEvent = buildBatch10CloudEvent({
        id: randomUUID(),
        feature,
        tenantId: auth.principal.tenantId,
        recordId: updated.record.id,
        action: "updated",
        data: {
          status: updated.record.status,
          version: updated.record.version,
          payload: cache ? metadata(updated.record).payload : updated.record.payload,
        },
      });

      return createNoStoreJsonResponse(
        {
          featureId: spec.featureId,
          contract: spec.contract,
          latencyMs,
          record: cache ? metadata(updated.record) : updated.record,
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
      rawBody = cache ? await cacheBody(request, request.method === "POST" ? undefined : 4096) : await request.json();
      if (rawBody instanceof Response) return rawBody;
    } catch {
      return createNoStoreJsonResponse(
        { error: "INVALID_JSON", message: "Request body must be valid JSON." },
        400
      );
    }

    const version = cache ? CacheDelete.safeParse(rawBody) : null;
    if (version && !version.success) return createNoStoreJsonResponse({ error: "VERSION_REQUIRED" }, 400);
    const parsed = Batch10DeleteSchema.safeParse(rawBody);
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
        parsed.data.id,
        version?.data.expectedVersion
      );
      if (!deleted) {
        if (cache) return createNoStoreJsonResponse({ error: "CACHE_MISSING_OR_STALE" }, 409);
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
