import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  enforceR11AuthGuard,
} from "../auth-guard";
import {
  BATCH4_FEATURES,
  buildBatch4SseStream,
  buildBatch4CloudEvent,
} from "./domain";
import type { Batch4HandlerDeps } from "./route-factory";
import type { Batch4Record } from "./repository";
import { canonicalChecksum } from "../crypto";
import { checkVault } from "./vault-policy";
import { F18CreateSchema, vaultEnvelope } from "./domain";
const feature = "f18";
const meta = BATCH4_FEATURES[feature];
const action = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  action: z.literal("revoke"),
});
const rotation = action.extend({
  action: z.literal("rotate"),
  envelope: vaultEnvelope,
});
function intact(row: Batch4Record) {
  const { tenantId, idempotencyKey, status, payload, version } = row;
  return (
    row.auditChecksum ===
    canonicalChecksum({ tenantId, idempotencyKey, status, payload, version })
  );
}
function visible(row: Batch4Record) {
  const { tenantId, id, status, payload, version } = row;
  return {
    id,
    tenantId,
    status,
    version,
    payload: { objectId: payload.objectId, envelope: payload.envelope },
  };
}
function error(status: number, code: string) {
  return json({ error: { code } }, status);
}
function unavailable() {
  return json(
    {
      error: {
        code: "SERVICE_UNAVAILABLE",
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

export function vaultHandlers(getDeps: () => Promise<Batch4HandlerDeps>) {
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
          ? buildBatch4SseStream(feature, tenantId, records)
          : json({ tenantId, records, featureId: meta.featureId }, 200);
      const read = () => bounded(request).catch(() => null);
      const allowed = await checkVault({
        actorId,
        tenantId,
        permission:
          operation === "GET"
            ? "read"
            : operation === "DELETE"
              ? "delete"
              : "edit",
      });
      if (allowed === null) return unavailable();
      if (!allowed) return error(403, "DENIED");
      if (operation === "GET") {
        const rows = await repo.listVault(tenantId, actorId);
        return history(
          rows
            .filter(
              (row) =>
                row.tenantId === tenantId &&
                row.payload.owner === actorId &&
                intact(row),
            )
            .map(visible),
        );
      }
      if (operation === "POST") {
        const parsed = F18CreateSchema.safeParse(await read());
        const key = headers.get("idempotency-key")?.trim();
        if (
          !parsed.success ||
          key !== parsed.data.envelope.objectId ||
          parsed.data.envelope.epoch !== 1
        )
          return error(400, "ENVELOPE_REQUIRED");
        const { envelope } = parsed.data;
        const digest = canonicalChecksum({ envelope, actorId, key });
        const { record, replayed } = await repo.create(feature, {
          tenantId,
          idempotencyKey:
            "vault:" + canonicalChecksum([actorId, envelope.objectId]),
          status: "sealed",
          payload: {
            objectId: envelope.objectId,
            owner: actorId,
            digest,
            envelope,
            used: [envelope.keyId],
          },
        });
        if (
          !intact(record) ||
          record.payload.owner !== actorId ||
          record.payload.digest !== digest ||
          record.version !== 1
        )
          return error(409, "REPLAY_CONFLICT");
        if (!replayed) await usage(record.id, 1);
        const cloudEvent = buildBatch4CloudEvent(feature, tenantId, record.id, {
          status: record.status,
          version: 1,
        });
        return json(
          { tenantId, record: visible(record), replayed, cloudEvent },
          replayed ? 200 : 201,
        );
      }
      const parsed =
        operation === "DELETE"
          ? action.safeParse(await read())
          : rotation.safeParse(await read());
      if (!parsed.success) return error(400, "INVALID_CHANGE");
      const { id, expectedVersion } = parsed.data;
      const row = await repo.lockVault(tenantId, id);
      if (!row || row.tenantId !== tenantId || row.payload.owner !== actorId)
        return error(404, "NOT_FOUND");
      if (
        !intact(row) ||
        row.version !== expectedVersion ||
        row.status === "revoked"
      )
        return error(409, "VERSION_CONFLICT");
      let payloadPatch: Record<string, unknown> = { envelope: null };
      let status = "revoked";
      if (parsed.data.action === "rotate") {
        const { envelope } = parsed.data;
        const used = row.payload.used as string[];
        if (
          envelope.objectId !== row.payload.objectId ||
          envelope.epoch !== row.version + 1 ||
          used.includes(envelope.keyId)
        )
          return error(409, "INVALID_ROTATION");
        payloadPatch = { envelope, used: [...used, envelope.keyId] };
        status = "rotated";
      }
      const result = await repo.updateWithOptimisticLock(feature, {
        tenantId,
        id,
        expectedVersion,
        status,
        payloadPatch,
      });
      if (!result.ok) return error(409, "VERSION_CONFLICT");
      await usage(id, 0);
      const cloudEvent = buildBatch4CloudEvent(feature, tenantId, id, {
        status,
        version: result.record.version,
      });
      return json(
        { tenantId, record: visible(result.record), cloudEvent },
        200,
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
