import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  enforceR11AuthGuard,
} from "../auth-guard";
import {
  BATCH3_FEATURES,
  buildBatch3SseStream,
  buildBatch3CloudEvent,
} from "./domain";
import type { Batch3HandlerDeps } from "./route-factory";
import type { Batch3Record } from "./repository";
import { canonicalChecksum } from "../crypto";
import { F12CreateSchema } from "./domain";
import { callApprovedTool, manifest, ScopeDenied } from "./mcp-client";
const feature = "f12";
const meta = BATCH3_FEATURES[feature];
const action = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  action: z.enum(["approve", "deny", "execute", "cancel"]),
});
const admin = (roles: readonly string[]) =>
  roles.some((x) => x === "owner" || x === "admin");
function view(row: Batch3Record, actor: string, reviewer: boolean) {
  const { id, version, status, tenantId, payload } = row;
  const own = payload.requester === actor;
  return {
    id,
    version,
    status,
    tenantId,
    payload: {
      ...F12CreateSchema.parse(payload.request),
      own,
      expiresAt: payload.expiresAt,
      canReview: !own && reviewer && status === "pending_approval",
    },
  };
}
function error(status: number, code: string) {
  return json({ error: { code } }, status);
}
function unavailable() {
  return json(
    {
      error: {
        code: "OWN20_PROVIDER_UNAVAILABLE",
        retryable: true,
        degraded_fallback_used: false,
        correlation_id: randomUUID(),
      },
    },
    503,
    { "retry-after": "15" },
  );
}
async function bounded(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error("Expected input");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 32768) throw Error("Input too large");
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function mcpHandlers(getDeps: () => Promise<Batch3HandlerDeps>) {
  function handle(operation: "GET" | "POST" | "PATCH" | "DELETE") {
    return async (request: Request) => {
      const started = performance.now();
      const { headers } = request;
      const url = new URL(request.url);
      const ids =
        Number(headers.has("x-api-key")) +
        Number(headers.has("authorization")) +
        (headers.get("cookie") ?? "")
          .split(";")
          .filter((x) => /^multica_(auth|session)=/.test(x.trim())).length;
      if (ids > 1) return error(401, "AMBIGUOUS_CREDENTIALS");
      const deps = await getDeps();
      const { repo, signingSecret, authLookup, resilience } = deps;
      const auth = await enforceR11AuthGuard(request, {
        requiredRole: "member",
        lookup: authLookup,
        signingSecret,
        targetTenantId: url.searchParams.get("tenantId") ?? undefined,
      });
      if (!auth.ok) return auth.response;
      const { tenantId, actorId } = auth.principal;
      if (resilience?.isDegraded(tenantId)) return unavailable();
      if (resilience && !resilience.consumeRateLimit(tenantId))
        return error(429, "RATE_LIMITED");
      const usage = (recordId: string | null, unitsConsumed: number) =>
        repo.appendUsageLedger({
          tenantId,
          actorId,
          operation,
          unitsConsumed,
          latencyMs: Math.round(performance.now() - started),
          featureId: meta.featureId,
          recordId,
        });
      const history = (records: Record<string, unknown>[]) =>
        headers.get("accept")?.includes("text/event-stream")
          ? buildBatch3SseStream(feature, tenantId, records)
          : json({ tenantId, records, featureId: meta.featureId }, 200);
      const read = () => bounded(request).catch(() => null);
      const human =
        admin(auth.principal.roles) &&
        auth.principal.authMethod === "session_cookie";
      if (operation === "GET") {
        const rows = await repo.listByTenant(feature, tenantId);
        return history(
          rows
            .filter(
              (row) =>
                row.payload.manifestHash === canonicalChecksum(manifest) &&
                (row.payload.requester === actorId ||
                  (human && row.status === "pending_approval")),
            )
            .map((row) => view(row, actorId, human)),
        );
      }
      if (operation === "DELETE") return error(409, "IMMUTABLE_REQUEST");
      if (operation === "POST") {
        const key = headers.get("idempotency-key")?.trim();
        const parsed = F12CreateSchema.safeParse(await read());
        if (!parsed.success || !key || !/^[!-~]{1,256}$/.test(key))
          return error(400, "INVALID_TOOL_INPUT");
        const digest = canonicalChecksum({
          tenantId,
          actorId,
          request: parsed.data,
        });
        const { record, replayed } = await repo.create(feature, {
          tenantId,
          idempotencyKey: key,
          status: "pending_approval",
          payload: {
            requester: actorId,
            request: parsed.data,
            manifestHash: canonicalChecksum(manifest),
            digest,
            expiresAt: Date.now() + 600000,
          },
        });
        if (
          record.payload.digest !== digest ||
          record.payload.requester !== actorId
        )
          return error(409, "KEY_CONFLICT");
        const cloudEvent = buildBatch3CloudEvent(feature, tenantId, record.id, {
          status: record.status,
          toolName: parsed.data.toolName,
        });
        return json(
          {
            tenantId,
            featureId: meta.featureId,
            record: view(record, actorId, human),
            cloudEvent,
            replayed,
          },
          replayed ? 200 : 201,
        );
      }
      const parsed = action.safeParse(await read());
      if (!parsed.success) return error(400, "INVALID_ACTION");
      const { id, expectedVersion, action: step } = parsed.data;
      const row = await repo.lockInvocation(tenantId, id);
      if (!row || row.tenantId !== tenantId) return error(404, "NOT_FOUND");
      const { payload, version, status, idempotencyKey } = row;
      const own = payload.requester === actorId;
      if (!own && !human) return error(404, "NOT_FOUND");
      if (version !== expectedVersion) return error(409, "VERSION_CONFLICT");
      if (
        row.auditChecksum !==
          canonicalChecksum({
            tenantId,
            idempotencyKey,
            status,
            payload,
            version,
          }) ||
        payload.manifestHash !== canonicalChecksum(manifest)
      )
        return error(409, "MANIFEST_CHANGED");
      const original = F12CreateSchema.safeParse(payload.request);
      if (!original.success || !Number.isSafeInteger(payload.expiresAt))
        return error(409, "INVALID_INVOCATION");
      const change = async (
        next: string,
        payloadPatch: Record<string, unknown>,
        output?: string,
      ) => {
        const result = await repo.updateWithOptimisticLock(feature, {
          tenantId,
          id,
          expectedVersion,
          status: next,
          payloadPatch,
        });
        if (!result.ok) return error(409, "VERSION_CONFLICT");
        if (next === "executed") await usage(id, 1);
        const cloudEvent = buildBatch3CloudEvent(feature, tenantId, id, {
          status: next,
          version: result.record.version,
        });
        return json(
          {
            tenantId,
            record: view(result.record, actorId, human),
            cloudEvent,
            ...(output ? { output } : {}),
          },
          200,
        );
      };
      if (
        step === "cancel" &&
        own &&
        ["pending_approval", "approved"].includes(status)
      )
        return change("cancelled", { cancelledAt: Date.now() });
      if (Date.now() >= Number(payload.expiresAt))
        return error(409, "INVOCATION_EXPIRED");
      if (step === "approve" || step === "deny") {
        if (own || !human) return error(403, "INDEPENDENT_REVIEW_REQUIRED");
        if (status !== "pending_approval") return error(409, "NOT_PENDING");
        return change(step === "approve" ? "approved" : "denied", {
          reviewer: actorId,
          reviewedAt: Date.now(),
        });
      }
      if (
        step !== "execute" ||
        !own ||
        status !== "approved" ||
        typeof payload.reviewer !== "string" ||
        payload.reviewer === actorId
      )
        return error(403, "APPROVAL_REQUIRED");
      const reviewer = await authLookup.findWorkspaceMembership(
        tenantId,
        payload.reviewer,
      );
      if (!reviewer?.active || !admin(reviewer.roles))
        return error(403, "REVIEWER_REVOKED");
      let output;
      try {
        output = await callApprovedTool(
          {
            tenantId,
            actorId,
            reviewerId: payload.reviewer,
            invocationId: id,
            request: original.data,
          },
          signingSecret,
          request.signal,
        );
      } catch (e) {
        return e instanceof ScopeDenied
          ? error(403, "CAPABILITY_DENIED")
          : unavailable();
      }
      if (request.signal.aborted || Date.now() >= Number(payload.expiresAt))
        return error(409, "INVOCATION_EXPIRED");
      return change(
        "executed",
        { executedAt: Date.now(), outputDigest: canonicalChecksum(output) },
        output,
      );
    };
  }
  return {
    GET: handle("GET"),
    POST: handle("POST"),
    PATCH: handle("PATCH"),
    DELETE: handle("DELETE"),
  };
}
