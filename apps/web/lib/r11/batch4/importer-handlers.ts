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
import { F19CreateSchema } from "./domain";
import { parseImport, type SourceRow } from "./import-source";
const feature = "f19";
const meta = BATCH4_FEATURES[feature];
const advance = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  action: z.enum(["resume", "cancel"]),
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
  const {
    templateName,
    sourceId,
    sourceFormat,
    total,
    cursor,
    invalidRows,
    results,
    importedItemCount,
    duplicates,
    failed,
  } = payload;
  return {
    id,
    tenantId,
    status,
    version,
    payload: {
      templateName,
      sourceId,
      sourceFormat,
      total,
      cursor,
      invalidRows,
      results,
      importedItemCount,
      duplicates,
      failed,
      progressPercent: Math.floor((Number(cursor) * 100) / Number(total)),
      isComplete: status === "completed" || status === "partial",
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
      if ((size += value.length) > 524288) throw Error("Input too large");
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function importerHandlers(getDeps: () => Promise<Batch4HandlerDeps>) {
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
      if (operation === "GET") {
        const rows = await repo.importHistory(tenantId, actorId);
        return history(
          rows
            .filter(
              (row) =>
                row.tenantId === tenantId &&
                row.idempotencyKey.startsWith("job:") &&
                row.payload.owner === actorId &&
                intact(row),
            )
            .map(visible),
        );
      }
      if (operation === "POST") {
        const input = F19CreateSchema.safeParse(await read());
        const retry = headers.get("idempotency-key")?.trim();
        if (!input.success || !retry || !/^[!-~]{1,255}$/.test(retry))
          return error(400, "INVALID_IMPORT");
        const pending = parseImport(input.data);
        if (!pending) return error(400, "INVALID_SOURCE");
        const { templateName, sourceFormat, sourceId } = input.data;
        const digest = canonicalChecksum(input.data);
        const invalidRows = pending.flatMap((r, i) =>
          "error" in r ? [i + 1] : [],
        );
        const payload = {
          templateName,
          sourceId,
          sourceFormat,
          owner: actorId,
          digest,
          total: pending.length,
          pending,
          invalidRows,
          results: [],
          cursor: 0,
          importedItemCount: 0,
          duplicates: 0,
          failed: 0,
        };
        const { record, replayed } = await repo.create(feature, {
          tenantId,
          idempotencyKey: "job:" + canonicalChecksum([actorId, retry]),
          status: "preview",
          payload,
        });
        if (
          !intact(record) ||
          record.tenantId !== tenantId ||
          record.payload.owner !== actorId ||
          record.payload.digest !== digest
        )
          return error(409, "IMPORT_CONFLICT");
        const cloudEvent = buildBatch4CloudEvent(feature, tenantId, record.id, {
          total: pending.length,
          status: record.status,
        });
        return json(
          { tenantId, record: visible(record), cloudEvent, replayed },
          replayed ? 200 : 201,
        );
      }
      const parsed = advance.safeParse(await read());
      if (
        !parsed.success ||
        (operation === "DELETE" && parsed.data.action !== "cancel")
      )
        return error(400, "INVALID_ACTION");
      const { id, action, expectedVersion } = parsed.data;
      const job = await repo.lockImport(tenantId, id);
      if (!job || job.tenantId !== tenantId || job.payload.owner !== actorId)
        return error(404, "NOT_FOUND");
      if (
        !intact(job) ||
        job.version !== expectedVersion ||
        !["preview", "in_progress"].includes(job.status)
      )
        return error(409, "VERSION_CONFLICT");
      const pending = [...(job.payload.pending as SourceRow[])];
      const results = [...(job.payload.results as Record<string, unknown>[])];
      const source = String(job.payload.sourceId);
      let created = 0,
        duplicates = Number(job.payload.duplicates),
        failed = Number(job.payload.failed);
      let status = "cancelled";
      if (action === "resume") {
        await repo.beginImportBatch(tenantId);
        for (const row of pending.splice(0, 25)) {
          const idx = results.length + 1;
          if ("error" in row) {
            results.push({ row: idx, outcome: row.error });
            failed++;
            continue;
          }
          const result = await repo.importIssue(tenantId, actorId, source, row);
          if (result.outcome === "created") created++;
          else if (result.outcome === "duplicate") duplicates++;
          else failed++;
          results.push({ row: idx, externalId: row.id, ...result });
        }
        status = pending.length
          ? "in_progress"
          : failed
            ? "partial"
            : "completed";
      }
      const change = await repo.updateWithOptimisticLock(feature, {
        tenantId,
        id,
        expectedVersion,
        status,
        payloadPatch: {
          pending: action === "cancel" ? [] : pending,
          results,
          duplicates,
          failed,
          cursor: results.length,
          importedItemCount: Number(job.payload.importedItemCount) + created,
        },
      });
      if (!change.ok) return error(409, "VERSION_CONFLICT");
      if (created) await usage(id, created);
      const cloudEvent = buildBatch4CloudEvent(feature, tenantId, id, {
        version: change.record.version,
        status,
        created,
        failed,
        duplicates,
      });
      return json(
        { tenantId, record: visible(change.record), cloudEvent },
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
