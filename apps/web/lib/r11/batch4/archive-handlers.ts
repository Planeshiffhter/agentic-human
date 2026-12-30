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
import { F17CreateSchema, computeStoragePartitionPlan } from "./domain";
const feature = "f17";
const meta = BATCH4_FEATURES[feature];
const cancel = z.strictObject({
  schemaVersion: z.literal(1),
  action: z.literal("cancel"),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
});
function visible(row: Batch4Record) {
  const { tenantId, id, status, version, payload } = row;
  const {
    source,
    periodMonth,
    partitionName,
    physicalPartition,
    hashBucket,
    retentionDays,
    verifiedAt,
    expiresAt,
    count,
    checksum,
  } = payload;
  return {
    id,
    tenantId,
    status,
    version,
    payload: {
      source,
      periodMonth,
      partitionName,
      physicalPartition,
      hashBucket,
      retentionDays,
      verifiedAt,
      expiresAt,
      count,
      checksum,
    },
  };
}
function valid(row: Batch4Record) {
  const { tenantId, idempotencyKey, status, payload, version } = row;
  return (
    payload.source === "activity_log" &&
    row.auditChecksum ===
      canonicalChecksum({ tenantId, idempotencyKey, status, payload, version })
  );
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

export function archiveHandlers(getDeps: () => Promise<Batch4HandlerDeps>) {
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
        requiredRole: "admin",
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
      if (operation === "GET") {
        const rows = await repo.listByTenant(feature, tenantId);
        return history(
          rows
            .filter((row) => row.tenantId === tenantId && valid(row))
            .map(visible),
        );
      }
      if (operation === "POST") {
        const input = F17CreateSchema.safeParse(await read());
        const key = headers.get("idempotency-key")?.trim();
        if (!input.success || !key || !/^[!-~]{1,255}$/.test(key))
          return error(400, "INVALID_PLAN");
        const plan = computeStoragePartitionPlan({ ...input.data, tenantId });
        const payload = { ...input.data, ...plan, requestedBy: actorId };
        const { record, replayed } = await repo.create(feature, {
          tenantId,
          idempotencyKey: key,
          status: "planned",
          payload,
        });
        if (
          record.tenantId !== tenantId ||
          !valid(record) ||
          Object.entries(payload).some(
            ([key, value]) => record.payload[key] !== value,
          )
        )
          return error(409, "KEY_CONFLICT");
        if (!replayed) await usage(record.id, 1);
        const cloudEvent = buildBatch4CloudEvent(feature, tenantId, record.id, {
          periodMonth: input.data.periodMonth,
          status: record.status,
        });
        return json(
          {
            featureId: meta.featureId,
            tenantId,
            record: visible(record),
            cloudEvent,
            replayed,
          },
          replayed ? 200 : 201,
        );
      }
      const input = cancel.safeParse(await read());
      if (!input.success) return error(400, "INVALID_CANCELLATION");
      const { id, expectedVersion } = input.data;
      const row = await repo.lockArchive(tenantId, id);
      if (!row || row.tenantId !== tenantId) return error(404, "NOT_FOUND");
      if (
        !valid(row) ||
        row.version !== expectedVersion ||
        row.status !== "planned"
      )
        return error(409, "VERSION_CONFLICT");
      const result = await repo.updateWithOptimisticLock(feature, {
        tenantId,
        id,
        expectedVersion,
        status: "cancelled",
        payloadPatch: { cancelledBy: actorId },
      });
      if (!result.ok) return error(409, "VERSION_CONFLICT");
      return json({ tenantId, record: visible(result.record) }, 200);
    };
  }
  return {
    GET: handle("GET"),
    POST: handle("POST"),
    PATCH: handle("PATCH"),
    DELETE: handle("DELETE"),
  };
}
