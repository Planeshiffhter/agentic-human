import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  enforceR11AuthGuard,
  createNoStoreJsonResponse as json,
} from "../auth-guard";
import { canonicalChecksum, hmacSha256Hex } from "../crypto";
import {
  buildBatch2CloudEvent,
  buildBatch2SseStream,
  BATCH2_FEATURES,
  F10CreateSchema,
  scanAndRedactDlp,
} from "./domain";
import { boundedJson, invokeR38, routerConfig } from "./router-client";
import type { Batch2HandlerDeps } from "./route-factory";
import type { Batch2Record } from "./repository";

const meta = BATCH2_FEATURES.f10;
const update = z.strictObject({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().positive(),
  status: z.literal("completed"),
});
const remove = update.omit({ status: true });
function reject(status: number, code: string) {
  return json({ error: { code } }, status);
}
function unavailable() {
  return json(
    {
      error: {
        code: "OWN04_PROVIDER_UNAVAILABLE",
        retryable: true,
        correlation_id: randomUUID(),
        degraded_fallback_used: false,
      },
    },
    503,
    { "retry-after": "15" },
  );
}
function receipt(row: Batch2Record) {
  const {
    id,
    status,
    tenantId,
    version,
    payload,
    createdAt,
    updatedAt,
    auditChecksum,
    idempotencyKey,
  } = row;
  if (
    canonicalChecksum({
      tenantId,
      idempotencyKey,
      payload,
      status,
      version,
    }) !== auditChecksum
  )
    throw Error("Receipt integrity");
  const safe = { ...payload };
  delete safe.actorId;
  delete safe.fingerprint;
  return {
    id,
    tenantId,
    status,
    version,
    payload: safe,
    auditChecksum,
    createdAt,
    updatedAt,
  };
}
export function routerHandlers(dependencies: () => Promise<Batch2HandlerDeps>) {
  function run(operation: "GET" | "POST" | "PATCH" | "DELETE") {
    return async (request: Request) => {
      const start = performance.now();
      try {
        const { headers } = request;
        const identities =
          Number(headers.has("x-api-key")) +
          Number(headers.has("authorization")) +
          (headers.get("cookie") ?? "")
            .split(";")
            .filter((x) => /^multica_(auth|session)=/.test(x.trim())).length;
        if (identities > 1) return reject(401, "AMBIGUOUS_CREDENTIALS");
        const deps = await dependencies();
        const { repo, authLookup, signingSecret, resilience } = deps;
        const auth = await enforceR11AuthGuard(request, {
          requiredRole:
            operation === "GET"
              ? "viewer"
              : operation === "DELETE"
                ? "admin"
                : "member",
          targetTenantId:
            new URL(request.url).searchParams.get("tenantId") ?? undefined,
          lookup: authLookup,
          signingSecret,
        });
        if (!auth.ok) return auth.response;
        const { tenantId, actorId } = auth.principal;
        if (resilience?.isDegraded(tenantId)) return unavailable();
        if (resilience && !resilience.consumeRateLimit(tenantId))
          return reject(429, "RATE_LIMITED");
        const ledger = (recordId: string | null, unitsConsumed = 1) =>
          repo.appendUsageLedger({
            tenantId,
            actorId,
            operation,
            featureId: meta.featureId,
            recordId,
            unitsConsumed,
            latencyMs: Math.round(performance.now() - start),
          });
        if (operation === "GET") {
          const rows = await repo.routerHistory(tenantId, actorId);
          const records = rows
            .filter(
              (r) =>
                r.tenantId === tenantId &&
                r.payload.actorId === actorId &&
                r.status !== "deleted",
            )
            .map(receipt);
          await ledger(null);
          if (headers.get("accept")?.includes("text/event-stream"))
            return buildBatch2SseStream("f10", tenantId, records);
          return json(
            {
              tenantId,
              featureId: meta.featureId,
              contract: meta.contract,
              records,
            },
            200,
          );
        }
        const raw = await boundedJson(request, 65536).catch(() => null);
        if (operation !== "POST") {
          const parsed = (operation === "PATCH" ? update : remove).safeParse(
            raw,
          );
          if (!parsed.success) return reject(400, "INVALID_UPDATE");
          const { id, expectedVersion } = parsed.data;
          const row = await repo.lockRoute(tenantId, id);
          if (
            !row ||
            row.payload.actorId !== actorId ||
            row.status === "deleted"
          )
            return reject(404, "NOT_FOUND");
          if (
            row.version !== expectedVersion ||
            (operation === "PATCH" && row.status === "completed")
          )
            return reject(409, "VERSION_CONFLICT");
          receipt(row);
          const changed = await repo.updateWithOptimisticLock("f10", {
            tenantId,
            id,
            expectedVersion,
            status: operation === "DELETE" ? "deleted" : "completed",
            payloadPatch:
              operation === "DELETE"
                ? { responseText: "", redactedPrompt: "" }
                : {},
          });
          if (!changed.ok) return reject(409, "VERSION_CONFLICT");
          await ledger(id, 0);
          return json(
            { tenantId, record: receipt(changed.record), usageRefunded: false },
            200,
          );
        }
        const parsed = F10CreateSchema.safeParse(raw);
        const key = headers.get("idempotency-key")?.trim();
        if (!parsed.success || !key || !/^[!-~]{1,256}$/.test(key))
          return reject(400, "INVALID_REQUEST");
        const { promptText, dlpMode, weights } = parsed.data;
        if (dlpMode === "block" && scanAndRedactDlp(promptText).findings.length)
          return reject(400, "DLP_POLICY_BLOCKED");
        const fingerprint = hmacSha256Hex(
          canonicalChecksum({ actorId, tenantId, request: parsed.data }),
          signingSecret,
        );
        const existing = await repo.findByIdempotencyKey("f10", tenantId, key);
        if (existing) {
          if (
            existing.status === "deleted" ||
            existing.payload.actorId !== actorId ||
            existing.payload.fingerprint !== fingerprint
          )
            return reject(409, "KEY_CONFLICT");
          return json(
            {
              tenantId,
              record: receipt(existing),
              replayed: true,
              featureId: meta.featureId,
            },
            200,
          );
        }
        let result;
        try {
          result = await invokeR38(
            {
              actorId,
              tenantId,
              key,
              secret: signingSecret,
              text: promptText,
              mode: dlpMode,
              weights,
              signal: request.signal,
            },
            deps.router ?? routerConfig(),
          );
        } catch {
          return unavailable();
        }
        const { record, replayed } = await repo.create("f10", {
          tenantId,
          idempotencyKey: key,
          status: result.outputBlocked ? "blocked" : "routed",
          payload: { schemaVersion: 1, actorId, fingerprint, ...result },
        });
        if (replayed) throw Error("Duplicate receipt");
        await ledger(record.id, result.usage.total_tokens);
        const cloudEvent = buildBatch2CloudEvent("f10", tenantId, record.id, {
          status: record.status,
          version: record.version,
          units: result.usage.total_tokens,
        });
        return json(
          {
            featureId: meta.featureId,
            tenantId,
            record: receipt(record),
            replayed: false,
            degradedMode: result.fallbackUsed,
            cloudEvent,
          },
          201,
        );
      } catch {
        return reject(503, "ROUTE_FAILED");
      }
    };
  }
  return {
    GET: run("GET"),
    POST: run("POST"),
    PATCH: run("PATCH"),
    DELETE: run("DELETE"),
  };
}
