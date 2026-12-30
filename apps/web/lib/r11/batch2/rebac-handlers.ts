import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  enforceR11AuthGuard,
} from "../auth-guard";
import { canonicalChecksum } from "../crypto";
import {
  BATCH2_FEATURES,
  buildBatch2SseStream,
  F09CreateSchema,
  RebacResourceSchema,
  signRebacOutboxReplay,
} from "./domain";
import { checkR22 } from "./r22-client";
import type { Batch2Record } from "./repository";
import type { Batch2HandlerDeps } from "./route-factory";

const changeSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
const meta = BATCH2_FEATURES.f09;
function reject(status: number, code: string) {
  return json({ error: { code } }, status);
}
function unavailable() {
  return json(
    {
      error: {
        code: "OWN19_PROVIDER_UNAVAILABLE",
        retryable: true,
        degraded_fallback_used: false,
        correlation_id: randomUUID(),
      },
    },
    503,
    { "retry-after": "15" },
  );
}
function valid(row: Batch2Record) {
  const { tenantId, idempotencyKey, payload, status, version } = row;
  return (
    row.auditChecksum ===
      canonicalChecksum({
        tenantId,
        idempotencyKey,
        payload,
        status,
        version,
      }) && payload.schemaVersion === 1
  );
}
function publicRecord(row: Batch2Record) {
  const {
    id,
    tenantId,
    status,
    payload,
    auditChecksum,
    version,
    createdAt,
    updatedAt,
  } = row;
  return {
    id,
    tenantId,
    status,
    payload,
    auditChecksum,
    version,
    createdAt,
    updatedAt,
  };
}

export function rebacHandlers(getDeps: () => Promise<Batch2HandlerDeps>) {
  function handle(operation: "GET" | "POST" | "PATCH" | "DELETE") {
    return async (request: Request) => {
      const start = performance.now();
      try {
        const url = new URL(request.url);
        const { headers } = request;
        const cookie = headers.get("cookie") ?? "";
        const count =
          Number(headers.has("x-api-key")) +
          Number(headers.has("authorization")) +
          cookie
            .split(";")
            .filter((x) => /^multica_(?:auth|session)=/.test(x.trim())).length;
        if (count > 1) return reject(401, "AMBIGUOUS_CREDENTIALS");
        const deps = await getDeps();
        const { repo, signingSecret, authLookup } = deps;
        const guard = await enforceR11AuthGuard(request, {
          requiredRole:
            operation === "GET"
              ? "viewer"
              : operation === "DELETE"
                ? "admin"
                : "member",
          targetTenantId: url.searchParams.get("tenantId") ?? undefined,
          lookup: authLookup,
          signingSecret,
        });
        if (!guard.ok) return guard.response;
        const { principal } = guard;
        const { tenantId, actorId } = principal;
        const subject = "user:" + actorId;
        const check = deps.checkPermission ?? checkR22;
        const ledger = async (recordId: string | null) =>
          repo.appendUsageLedger({
            tenantId,
            actorId,
            operation,
            recordId,
            featureId: meta.featureId,
            unitsConsumed: 1,
            latencyMs: Math.round(performance.now() - start),
          });
        if (operation === "GET") {
          const parsed = RebacResourceSchema.safeParse(
            url.searchParams.get("object") ?? "workspace:self",
          );
          if (!parsed.success || url.searchParams.getAll("object").length > 1)
            return reject(400, "INVALID_OBJECT");
          const decision = await check(principal, parsed.data, "read");
          if (!decision) return unavailable();
          if (!decision.allowed) return reject(403, "RELATIONSHIP_DENIED");
          const rows = await repo.rebacReceipts(tenantId, subject, parsed.data);
          if (
            rows.some(
              (r) =>
                !valid(r) ||
                r.tenantId !== tenantId ||
                r.payload.object !== parsed.data ||
                r.payload.subject !== subject,
            )
          )
            throw new Error("Receipt integrity");
          const records = rows
            .filter((r) => r.status !== "deleted")
            .map(publicRecord);
          await ledger(null);
          if (headers.get("accept")?.includes("text/event-stream")) {
            const stream = buildBatch2SseStream("f09", tenantId, records);
            stream.headers.set("x-r11-degraded", String(decision.cached));
            return stream;
          }
          return json(
            {
              featureId: meta.featureId,
              tenantId,
              contract: meta.contract,
              degradedMode: decision.cached,
              records,
            },
            200,
          );
        }
        const raw: unknown = await request.json().catch(() => null);
        const key = headers.get("idempotency-key")?.trim();
        let previous: Batch2Record | null = null;
        let object: string;
        if (operation === "POST") {
          const body = F09CreateSchema.safeParse(raw);
          if (!body.success || !key || !/^[!-~]{1,256}$/.test(key))
            return reject(400, "INVALID_DECISION");
          object = body.data.object;
          previous = await repo.findByIdempotencyKey("f09", tenantId, key);
          if (
            previous &&
            (previous.payload.subject !== subject ||
              previous.payload.object !== object ||
              previous.status === "deleted")
          )
            return reject(409, "KEY_CONFLICT");
        } else {
          const body = changeSchema.safeParse(raw);
          if (!body.success) return reject(400, "INVALID_CHANGE");
          previous = await repo.rebacReceipt(tenantId, body.data.id);
          if (
            !previous ||
            previous.payload.subject !== subject ||
            previous.status === "deleted"
          )
            return reject(404, "NOT_FOUND");
          if (previous.version !== body.data.expectedVersion)
            return reject(409, "VERSION_CONFLICT");
          object = RebacResourceSchema.parse(previous.payload.object);
        }
        if (previous && (!valid(previous) || previous.tenantId !== tenantId))
          throw new Error("Invalid prior receipt");
        const relation = operation === "DELETE" ? "delete" : "edit";
        const decision = await check(principal, object, relation);
        if (!decision || decision.cached) return unavailable();
        if (!decision.allowed) return reject(403, "RELATIONSHIP_DENIED");
        if (operation === "POST" && previous)
          return json(
            {
              featureId: meta.featureId,
              tenantId,
              record: publicRecord(previous),
              idempotentReplay: true,
            },
            200,
          );
        const eventId = randomUUID();
        const payload = {
          schemaVersion: 1,
          subject,
          object,
          relation,
          allowed: true,
          revision: decision.revision,
          outboxEventId: eventId,
          outboxSignature: signRebacOutboxReplay(
            tenantId,
            eventId,
            true,
            signingSecret,
          ),
        };
        const status = operation === "DELETE" ? "deleted" : "verified";
        let record: Batch2Record;
        if (previous) {
          const result = await repo.updateWithOptimisticLock("f09", {
            tenantId,
            id: previous.id,
            expectedVersion: previous.version,
            status,
            payloadPatch: payload,
          });
          if (!result.ok) return reject(409, "VERSION_CONFLICT");
          record = result.record;
        } else {
          const result = await repo.create("f09", {
            tenantId,
            idempotencyKey: key!,
            status,
            payload,
          });
          if (result.replayed) return reject(409, "KEY_CONFLICT");
          record = result.record;
        }
        await repo.enqueueRebacEvent(
          record,
          eventId,
          meta.eventType,
          signingSecret,
        );
        await ledger(record.id);
        return json(
          {
            featureId: meta.featureId,
            tenantId,
            record: publicRecord(record),
            idempotentReplay: false,
          },
          operation === "POST" ? 201 : 200,
        );
      } catch {
        return reject(503, "REBAC_UNAVAILABLE");
      }
    };
  }
  return {
    GET: handle("GET"),
    POST: handle("POST"),
    PATCH: handle("PATCH"),
    DELETE: handle("DELETE"),
  };
}
