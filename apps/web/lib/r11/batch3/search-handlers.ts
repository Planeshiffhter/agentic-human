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
import { F14CreateSchema } from "./domain";
import { hmacSha256Hex } from "../crypto";
import { requestRanks, ranks, fuse } from "./search-client";
const feature = "f14";
const meta = BATCH3_FEATURES[feature];
const remove = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
});
function checkpoint(row: Batch3Record) {
  const { tenantId, idempotencyKey, status, version, payload } = row;
  if (
    row.auditChecksum !==
    canonicalChecksum({ tenantId, idempotencyKey, status, version, payload })
  )
    throw Error("Inconsistent checkpoint");
  return ranks.parse(payload.ranks);
}
function error(status: number, code: string) {
  return json({ error: { code } }, status);
}
function unavailable() {
  return json(
    {
      error: {
        code: "OWN07_PROVIDER_UNAVAILABLE",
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

export function searchHandlers(getDeps: () => Promise<Batch3HandlerDeps>) {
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
      async function render(rows: readonly Batch3Record[]) {
        const lists = rows.map(checkpoint);
        const sources = await repo.searchSources(tenantId, actorId, [
          ...new Set(
            lists.flatMap((set) =>
              [...set.lexical, ...set.vector].map((x) => x.id),
            ),
          ),
        ]);
        return rows.map((row, i) => ({
          tenantId,
          id: row.id,
          version: row.version,
          status: row.status,
          createdAt: row.createdAt,
          payload: {
            results: fuse(lists[i]!, sources, Number(row.payload.topK)).results,
          },
        }));
      }
      if (operation === "GET")
        return history(
          await render(await repo.searchHistory(tenantId, actorId)),
        );
      if (operation === "PATCH") return error(409, "IMMUTABLE_CHECKPOINT");
      if (operation === "DELETE") {
        const parsed = remove.safeParse(await read());
        if (!parsed.success) return error(400, "INVALID_REQUEST");
        const { id, expectedVersion } = parsed.data;
        const row = await repo.lockSearch(tenantId, id);
        if (
          !row ||
          row.tenantId !== tenantId ||
          row.payload.actorId !== actorId
        )
          return error(404, "NOT_FOUND");
        if (row.status !== "completed" || row.version !== expectedVersion)
          return error(409, "VERSION_CONFLICT");
        const next = await repo.updateWithOptimisticLock(feature, {
          tenantId,
          id,
          expectedVersion,
          status: "deleted",
          payloadPatch: { ranks: null, digest: null },
        });
        if (!next.ok) return error(409, "VERSION_CONFLICT");
        return json(
          {
            tenantId,
            record: {
              id,
              tenantId,
              status: "deleted",
              version: next.record.version,
              payload: { results: [] },
            },
          },
          200,
        );
      }
      const key = headers.get("idempotency-key")?.trim();
      const input = F14CreateSchema.safeParse(await read());
      if (!input.success || !key || !/^[!-~]{1,256}$/.test(key))
        return error(400, "INVALID_SEARCH");
      const digest = hmacSha256Hex(
        canonicalChecksum({ tenantId, actorId, request: input.data }),
        signingSecret,
      );
      const prior = await repo.findByIdempotencyKey(feature, tenantId, key);
      if (prior) {
        if (
          prior.payload.actorId !== actorId ||
          prior.status !== "completed" ||
          prior.payload.digest !== digest
        )
          return error(409, "KEY_CONFLICT");
        return json(
          {
            tenantId,
            featureId: meta.featureId,
            record: (await render([prior]))[0],
            replayed: true,
          },
          200,
        );
      }
      const { queryText, topK } = input.data;
      const projects = await repo.searchProjects(tenantId, actorId);
      let raw;
      try {
        raw = await requestRanks({
          workspace: tenantId,
          actor: actorId,
          projects,
          queryText,
          signal: request.signal,
        });
      } catch {
        return unavailable();
      }
      const candidates = [
        ...new Set([...raw.lexical, ...raw.vector].map((x) => x.id)),
      ];
      const sources = await repo.searchSources(tenantId, actorId, candidates);
      const { lexical, vector, results } = fuse(raw, sources, topK);
      const { record, replayed } = await repo.create(feature, {
        tenantId,
        idempotencyKey: key,
        status: "completed",
        payload: { actorId, digest, topK, ranks: { lexical, vector } },
      });
      if (replayed) throw Error("Conflicting receipt");
      await usage(record.id, 1);
      const cloudEvent = buildBatch3CloudEvent(feature, tenantId, record.id, {
        version: record.version,
      });
      return json(
        {
          tenantId,
          featureId: meta.featureId,
          record: {
            id: record.id,
            tenantId,
            version: record.version,
            status: record.status,
            createdAt: record.createdAt,
            payload: { results },
          },
          cloudEvent,
          replayed: false,
        },
        201,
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
