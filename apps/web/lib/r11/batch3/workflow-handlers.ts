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
import {
  F13CreateSchema,
  computeOutboxPartition,
  signWorkflowOutboxPayload,
} from "./domain";
import { envelope, deliver } from "./outbox";
const feature = "f13";
const meta = BATCH3_FEATURES[feature];
const action = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  action: z.enum(["claim", "deliver", "redrive"]),
});
function view(row: Batch3Record) {
  const { id, tenantId, version, status, createdAt, payload } = row;
  const {
    workflowId,
    outboxEventId,
    eventType,
    partition,
    retryAttempt,
    deliverySignature,
    receiptId,
    nextAttemptAt,
  } = payload;
  return {
    id,
    tenantId,
    version,
    status,
    createdAt,
    payload: {
      workflowId,
      outboxEventId,
      eventType,
      partition,
      retryAttempt,
      deliverySignature,
      receiptId,
      nextAttemptAt,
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
        code: "OWN05_PROVIDER_UNAVAILABLE",
        retryable: true,
        degraded_fallback_used: true,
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

export function workflowHandlers(getDeps: () => Promise<Batch3HandlerDeps>) {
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
        requiredRole: operation === "GET" ? "viewer" : "admin",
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
      if (operation === "GET") {
        const pending = url.searchParams.get("pending") === "1";
        const rows = pending
          ? await repo.dueEvents(tenantId)
          : await repo.listByTenant(feature, tenantId);
        return history(rows.map(view));
      }
      if (operation === "DELETE") return error(409, "OUTBOX_IMMUTABLE");
      if (operation === "POST") {
        const key = headers.get("idempotency-key")?.trim();
        const parsed = F13CreateSchema.safeParse(await read());
        if (
          !parsed.success ||
          !key ||
          !/^[!-~]{1,256}$/.test(key) ||
          key.startsWith("R11-")
        )
          return error(400, "INVALID_WORKFLOW");
        const { workflowId, eventType, eventData, partitionCount } =
          parsed.data;
        const outboxEventId = randomUUID();
        const digest = canonicalChecksum({
          actorId,
          tenantId,
          input: parsed.data,
        });
        const { record, replayed } = await repo.create(feature, {
          tenantId,
          idempotencyKey: key,
          status: "enqueued",
          payload: {
            workflowId,
            outboxEventId,
            eventType,
            eventData,
            partition: computeOutboxPartition(
              tenantId,
              workflowId,
              partitionCount,
            ),
            digest,
            deliverySignature: signWorkflowOutboxPayload(
              tenantId,
              outboxEventId,
              eventType,
              signingSecret,
            ),
            retryAttempt: 0,
            nextAttemptAt: 0,
          },
        });
        if (record.payload.digest !== digest) return error(409, "KEY_CONFLICT");
        if (!replayed) await usage(record.id, 1);
        const cloudEvent = buildBatch3CloudEvent(feature, tenantId, record.id, {
          outboxEventId: record.payload.outboxEventId,
          workflowId,
        });
        return json(
          {
            tenantId,
            featureId: meta.featureId,
            record: view(record),
            replayed,
            cloudEvent: {
              ...cloudEvent,
              id: record.payload.outboxEventId,
              time: record.createdAt,
            },
          },
          replayed ? 200 : 201,
        );
      }
      const parsed = action.safeParse(await read());
      if (!parsed.success) return error(400, "INVALID_ACTION");
      const { id, expectedVersion, action: step } = parsed.data;
      const row = await repo.lockEvent(tenantId, id);
      if (!row || row.tenantId !== tenantId) return error(404, "NOT_FOUND");
      if (row.version !== expectedVersion)
        return error(409, "VERSION_CONFLICT");
      try {
        envelope(row, signingSecret);
      } catch {
        return error(409, "DAMAGED_OUTBOX");
      }
      const mutate = async (
        status: string,
        payloadPatch: Record<string, unknown>,
      ) => {
        const next = await repo.updateWithOptimisticLock(feature, {
          id,
          tenantId,
          expectedVersion,
          status,
          payloadPatch,
        });
        if (!next.ok) return error(409, "VERSION_CONFLICT");
        return json({ tenantId, record: view(next.record) }, 200);
      };
      const now = Date.now(),
        attempt = Number(row.payload.retryAttempt),
        due = Number(row.payload.nextAttemptAt ?? 0);
      if (row.status === "delivered")
        return json({ tenantId, record: view(row), replayed: true }, 200);
      if (
        !Number.isInteger(attempt) ||
        attempt < 0 ||
        !Number.isFinite(due) ||
        !["enqueued", "retrying"].includes(row.status)
      )
        return error(409, "INVALID_STATE");
      if (step === "redrive") {
        if (attempt < 4 || due > now) return error(409, "NOT_EXHAUSTED");
        return mutate("enqueued", { retryAttempt: 0, nextAttemptAt: 0 });
      }
      if (step === "claim") {
        if (due > now || attempt >= 4) return error(409, "NOT_DUE");
        // Commit a bounded lease before sending. Crashes and lost replies leave
        // the same immutable event eligible again after this deadline.
        return mutate("retrying", {
          retryAttempt: attempt + 1,
          nextAttemptAt:
            now + 8000 * 2 ** attempt + Math.floor(Math.random() * 1000),
        });
      }
      if (row.status !== "retrying" || due <= now || attempt < 1)
        return error(409, "LEASE_EXPIRED");
      let receiptId;
      try {
        receiptId = await deliver(row, signingSecret, request.signal);
      } catch {
        return unavailable();
      }
      return mutate("delivered", {
        receiptId,
        deliveredAt: Date.now(),
        nextAttemptAt: null,
      });
    };
  }
  return {
    GET: handle("GET"),
    POST: handle("POST"),
    PATCH: handle("PATCH"),
    DELETE: handle("DELETE"),
  };
}
