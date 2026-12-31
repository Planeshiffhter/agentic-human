import { documentCheckpoint } from "./checkpoint";
import { withR11Runtime } from "../runtime";
import { randomUUID } from "node:crypto";
import {
  createNoStoreJsonResponse,
  createPgAuthLookup,
  enforceR11AuthGuard,
  workspaceForFailure,
  type AuthLookupPort,
  type R11Role,
} from "../auth-guard";
import {
  canonicalChecksum,
  getValidatedSigningSecret,
} from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  BATCH1_FEATURES,
  buildCloudEvent,
  buildSseProgressStream,
  computeApprovalSeal,
  DeleteRecordSchema,
  F01CreateSchema,
  F02CreateSchema,
  F03CreateSchema,
  F04CreateSchema,
  F05CreateSchema,
  mergeVectorClocks,
  PatchRecordSchema,
  type TenantResilienceController,
  validateAcyclicDag,
} from "./domain";
import {
  PgBatch1Repository,
  type Batch1FeatureKey,
} from "./repository";

export interface Batch1HandlerDeps {
  readonly repo: PgBatch1Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret: string;
  readonly resilience?: TenantResilienceController;
}

async function resolveDefaultDeps(): Promise<Batch1HandlerDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch1Repository(db),
    authLookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
  };
}

function measureLatencyMs(startMs: number): number {
  return Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
}

function parseCreatePayload(feature: Batch1FeatureKey, raw: unknown) {
  switch (feature) {
    case "f01":
      return F01CreateSchema.safeParse(raw);
    case "f02":
      return F02CreateSchema.safeParse(raw);
    case "f03":
      return F03CreateSchema.safeParse(raw);
    case "f04":
      return F04CreateSchema.safeParse(raw);
    case "f05":
      return F05CreateSchema.safeParse(raw);
  }
}

export function createBatch1RouteHandlers(
  feature: Batch1FeatureKey,
  depsOverride?: Batch1HandlerDeps
) {
  if (depsOverride) return makeHandlers(feature, depsOverride);
  return withR11Runtime(feature, makeHandlers(feature));
}

function makeHandlers(feature: Batch1FeatureKey, depsOverride?: Batch1HandlerDeps) {
  const meta = BATCH1_FEATURES[feature];

  async function getDeps(): Promise<Batch1HandlerDeps> {
    if (depsOverride) return depsOverride;
    return resolveDefaultDeps();
  }

  async function GET(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    const url = new URL(request.url);
    if (feature === "f01" && url.searchParams.has("roomId")) return documentCheckpoint(request);
    const targetTenantId = url.searchParams.get("tenantId") ?? undefined;
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: feature === "f04" ? "operator" : "viewer",
      ...(targetTenantId ? { targetTenantId } : {}),
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;

    const { tenantId } = auth.principal;
    if (deps.resilience?.isTenantDegraded(tenantId)) {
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

    let records;
    let next: number | null = null;
    if (feature === "f04") {
      const before = Number(url.searchParams.get("before") ?? "2147483648");
      if (!Number.isSafeInteger(before) || before < 1 || before > 2147483648) {
        return createNoStoreJsonResponse({ error: { code: "INVALID_CURSOR" } }, 400);
      }
      const page = await deps.repo.replayPage(tenantId, before);
      if (!page) return createNoStoreJsonResponse({ error: { code: "INVALID_CHAIN" } }, 409);
      ({ items: records, next } = page);
    } else {
      records = await deps.repo.listByTenant(feature, tenantId);
    }
    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/event-stream")) {
      return buildSseProgressStream(
        feature,
        tenantId,
        records.map((r) => ({ ...r }))
      );
    }

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        tenantId,
        degradedMode: deps.resilience?.isTenantDegraded(tenantId) ?? false,
        serverLatencyMs: measureLatencyMs(startMs),
        items: records,
        ...(feature === "f04" ? { next, schemaVersion: 1 } : {}),
      },
      200
    );
  }

  async function POST(request: Request): Promise<Response> {
    const startMs = performance.now();
    const deps = await getDeps();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Malformed JSON request body" } },
        400
      );
    }

    if (feature === "f01" && rawBody && typeof rawBody === "object" && "schemaVersion" in rawBody) {
      return documentCheckpoint(request, rawBody);
    }
    const parsed = parseCreatePayload(feature, rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Schema validation failed",
            issues: parsed.error.issues,
          },
        },
        400
      );
    }

    const requiredRole: R11Role =
      feature === "f05" &&
      "decision" in parsed.data &&
      parsed.data.decision !== "pending"
        ? "admin"
        : "operator";

    const auth = await enforceR11AuthGuard(request, {
      requiredRole,
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;

    const { tenantId, actorId } = auth.principal;
    if (deps.resilience?.isTenantDegraded(tenantId)) {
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

    const suppliedKey = request.headers.get("idempotency-key")?.trim();
    if ((feature === "f04" || feature === "f02") && !suppliedKey) {
      return createNoStoreJsonResponse({ error: { code: "MISSING_IDEMPOTENCY_KEY" } }, 400);
    }
    if ((feature === "f01" && suppliedKey?.startsWith("checkpoint/")) ||
        (feature === "f05" && suppliedKey?.startsWith("dispatch/"))) {
      return createNoStoreJsonResponse({ error: { code: "RESERVED_IDEMPOTENCY_KEY" } }, 400);
    }
    const idempotencyKey = feature === "f04" ? `note/${actorId}/${suppliedKey}` : suppliedKey || randomUUID();
    const existing = await deps.repo.findByIdempotencyKey(
      feature,
      tenantId,
      idempotencyKey
    );
    if (existing) {
      if ((feature === "f02" || feature === "f05") && (existing.payloadJson.createdBy !== actorId ||
          existing.payloadJson.requestDigest !== canonicalChecksum(parsed.data))) {
        return createNoStoreJsonResponse({ error: { code: "IDEMPOTENCY_CONFLICT" } }, 409);
      }
      if (feature === "f04" && existing.payloadJson.requestDigest !== canonicalChecksum(parsed.data)) {
        return createNoStoreJsonResponse({ error: { code: "IDEMPOTENCY_CONFLICT" } }, 409);
      }
      return createNoStoreJsonResponse(
        {
          featureId: meta.featureId,
          idempotentReplay: true,
          serverLatencyMs: measureLatencyMs(startMs),
          item: existing,
          event: buildCloudEvent(feature, tenantId, existing.id, {
            replay: true,
            auditChecksum: existing.auditChecksum,
          }),
        },
        200
      );
    }

    const recordId = randomUUID();
    let payloadJson: Record<string, unknown> = { ...parsed.data, createdBy: actorId };
    let status = "active";

    let approvalSeal: string | undefined;

    if (feature === "f01") {
      const f01Data = parsed.data as ReturnType<typeof F01CreateSchema.parse>;
      const dag = validateAcyclicDag(f01Data.nodes, f01Data.edges);
      if (!dag.valid) {
        return createNoStoreJsonResponse(
          { error: { code: "CYCLIC_DAG", message: dag.reason } },
          400
        );
      }
      payloadJson = { ...payloadJson, topologicalOrder: dag.topologicalOrder };
    } else if (feature === "f02") {
      payloadJson.requestDigest = canonicalChecksum(parsed.data);
      status = "queued";
    } else if (feature === "f03") {
      const f03Data = parsed.data as ReturnType<typeof F03CreateSchema.parse>;
      payloadJson = {
        ...payloadJson,
        vectorClock: mergeVectorClocks({}, f03Data.vectorClock),
      };
    } else if (feature === "f04") {
      const f04Data = parsed.data as ReturnType<typeof F04CreateSchema.parse>;
      if (f04Data.expectedVersion !== undefined &&
          f04Data.expectedVersion !== await deps.repo.lockReplay(tenantId)) {
        return createNoStoreJsonResponse({ error: { code: "STALE_REPLAY" } }, 409);
      }
      status = "annotated";
      payloadJson = { ...payloadJson, kind: "annotation", requestDigest: canonicalChecksum(parsed.data) };
    } else if (feature === "f05") {
      const f05Data = parsed.data as ReturnType<typeof F05CreateSchema.parse>;
      const dag = validateAcyclicDag(f05Data.policyNodes, f05Data.policyEdges);
      if (!dag.valid) {
        return createNoStoreJsonResponse(
          { error: { code: "CYCLIC_POLICY_DAG", message: dag.reason } },
          400
        );
      }
      // Policy records cannot authorize an actual dispatch. The runner alone
      // can append the separate one-use receipt after human approval.
      payloadJson.protocol = "policy-v1";
      payloadJson.requestDigest = canonicalChecksum(parsed.data);
      status = f05Data.decision;
      approvalSeal = computeApprovalSeal(
        {
          tenantId,
          recordId,
          toolName: f05Data.toolName,
          requestedScope: f05Data.requestedScope,
          decision: status,
          actorId,
        },
        deps.signingSecret
      );
      payloadJson = { ...payloadJson, topologicalOrder: dag.topologicalOrder };
    }

    const auditChecksum = canonicalChecksum({
      featureId: meta.featureId,
      tenantId,
      recordId,
      status,
      prevChecksum: null,
      payloadJson,
    });

    const created = await deps.repo.create(feature, {
      id: recordId,
      tenantId,
      idempotencyKey,
      status,
      payloadJson,
      auditChecksum,
      ...(approvalSeal !== undefined ? { approvalSeal } : {}),
    });

    // Another transaction may have won the unique key after the initial lookup.
    if (feature === "f05" && created.id !== recordId) {
      if (created.payloadJson.createdBy !== actorId ||
          created.payloadJson.requestDigest !== payloadJson.requestDigest) {
        return createNoStoreJsonResponse({ error: { code: "IDEMPOTENCY_CONFLICT" } }, 409);
      }
      return createNoStoreJsonResponse({
        featureId: meta.featureId, idempotentReplay: true, item: created,
        serverLatencyMs: measureLatencyMs(startMs),
        event: buildCloudEvent(feature, tenantId, created.id, { replay: true, auditChecksum: created.auditChecksum }),
      }, 200);
    }

    if (feature === "f02") {
      const f02Data = parsed.data as ReturnType<typeof F02CreateSchema.parse>;
      await deps.repo.recordImmutableUsage(
        randomUUID(),
        tenantId,
        created.id,
        f02Data.estimatedUnits
      );
      await deps.repo.notifyBoard(tenantId);
    }

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        idempotentReplay: false,
        degradedMode: deps.resilience?.isTenantDegraded(tenantId) ?? false,
        serverLatencyMs: measureLatencyMs(startMs),
        item: created,
        event: buildCloudEvent(feature, tenantId, created.id, {
          status: created.status,
          auditChecksum: created.auditChecksum,
        }),
      },
      201
    );
  }

  async function rejectRewrite(request: Request) {
    const deps = await getDeps();
    const auth = await enforceR11AuthGuard(request, {
      requiredRole: "operator", lookup: deps.authLookup, signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;
    return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_HISTORY" } }, 405, { allow: "GET, POST, OPTIONS" });
  }

  async function PATCH(request: Request): Promise<Response> {
    if (feature === "f04") return rejectRewrite(request);
    const startMs = performance.now();
    const deps = await getDeps();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Malformed JSON request body" } },
        400
      );
    }

    const parsed = PatchRecordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid update payload",
            issues: parsed.error.issues,
          },
        },
        400
      );
    }

    const requiredRole: R11Role =
      feature === "f05" &&
      (parsed.data.status === "approved" || parsed.data.status === "rejected")
        ? "admin"
        : "operator";

    const auth = await enforceR11AuthGuard(request, {
      requiredRole,
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;

    const { tenantId, actorId } = auth.principal;
    if (deps.resilience?.isTenantDegraded(tenantId)) {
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
    if (feature === "f01" && parsed.data.id.startsWith("checkpoint/")) {
      return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_CHECKPOINT" } }, 409);
    }
    if (feature === "f05" && (parsed.data.id.startsWith("dispatch/") ||
        !["approved", "rejected"].includes(parsed.data.status) || Object.keys(parsed.data.payloadPatch).length)) {
      return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_APPROVAL_SCOPE" } }, 409);
    }
    const existing = await deps.repo.getById(feature, tenantId, parsed.data.id);
    if (!existing) {
      return createNoStoreJsonResponse(
        { error: { code: "NOT_FOUND", message: "Record not found" } },
        404
      );
    }

    if (feature === "f05" && existing.status !== "pending") {
      return createNoStoreJsonResponse({ error: { code: "DECISION_ALREADY_RECORDED" } }, 409);
    }
    const nextPayload: Record<string, unknown> = {
      ...existing.payloadJson,
      ...parsed.data.payloadPatch,
      ...(feature === "f05" ? { decision: parsed.data.status } : {}),
      updatedBy: actorId,
    };

    const approvalSeal =
      feature === "f05"
        ? computeApprovalSeal(
            {
              tenantId,
              recordId: existing.id,
              toolName: String(nextPayload.toolName ?? ""),
              requestedScope: String(nextPayload.requestedScope ?? ""),
              decision: parsed.data.status,
              actorId,
            },
            deps.signingSecret
          )
        : undefined;

    const auditChecksum = canonicalChecksum({
      featureId: meta.featureId,
      tenantId,
      recordId: existing.id,
      status: parsed.data.status,
      version: parsed.data.expectedVersion + 1,
      payloadJson: nextPayload,
    });

    const updated = await deps.repo.updateWithOptimisticLock(feature, {
      id: parsed.data.id,
      tenantId,
      expectedVersion: parsed.data.expectedVersion,
      status: parsed.data.status,
      payloadJson: nextPayload,
      auditChecksum,
      ...(approvalSeal !== undefined ? { approvalSeal } : {}),
    });

    if (!updated.ok) {
      return createNoStoreJsonResponse(
        {
          error: {
            code: updated.reason === "CONFLICT" ? "VERSION_CONFLICT" : "NOT_FOUND",
            message:
              updated.reason === "CONFLICT"
                ? "Optimistic concurrency version mismatch"
                : "Record not found",
          },
        },
        updated.reason === "CONFLICT" ? 409 : 404
      );
    }

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        serverLatencyMs: measureLatencyMs(startMs),
        item: updated.record,
      },
      200
    );
  }

  async function DELETE(request: Request): Promise<Response> {
    if (feature === "f04") return rejectRewrite(request);
    const startMs = performance.now();
    const deps = await getDeps();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return createNoStoreJsonResponse(
        { error: { code: "INVALID_JSON", message: "Malformed JSON request body" } },
        400
      );
    }

    const parsed = DeleteRecordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return createNoStoreJsonResponse(
        { error: { code: "VALIDATION_ERROR", message: "Invalid delete payload" } },
        400
      );
    }

    const auth = await enforceR11AuthGuard(request, {
      requiredRole: "admin",
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) return auth.response;

    const { tenantId } = auth.principal;
    if (deps.resilience?.isTenantDegraded(tenantId)) {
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

    if (feature === "f01" && parsed.data.id.startsWith("checkpoint/")) {
      return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_CHECKPOINT" } }, 409);
    }
    if (feature === "f05") {
      const record = await deps.repo.getById(feature, tenantId, parsed.data.id);
      if (parsed.data.id.startsWith("dispatch/") || (record && record.status !== "pending")) {
        return createNoStoreJsonResponse({ error: { code: "IMMUTABLE_HISTORY" } }, 409);
      }
    }
    const deleted = await deps.repo.softDelete(
      feature,
      auth.principal.tenantId,
      parsed.data.id
    );
    if (!deleted) {
      return createNoStoreJsonResponse(
        { error: { code: "NOT_FOUND", message: "Record not found" } },
        404
      );
    }

    return createNoStoreJsonResponse(
      {
        featureId: meta.featureId,
        deleted: true,
        immutableLedgerPreserved: true,
        serverLatencyMs: measureLatencyMs(startMs),
      },
      200
    );
  }

  async function OPTIONS(): Promise<Response> {
    return new Response(null, {
      status: 204,
      headers: {
        allow: feature === "f04" ? "GET, POST, OPTIONS" : "GET, POST, PATCH, DELETE, OPTIONS",
        "cache-control": "no-store",
      },
    });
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
    OPTIONS,
  };
}
