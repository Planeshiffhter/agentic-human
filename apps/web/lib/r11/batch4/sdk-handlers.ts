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
import { sha256Hex, constantTimeEqualHex } from "../crypto";
import { F16CreateSchema, buildFrozenSdkGrant } from "./domain";
import manifest from "./sdk/manifest.json";
const feature = "f16";
const meta = BATCH4_FEATURES[feature];
const revoke = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  action: z.literal("revoke").optional(),
});
function view(row: Batch4Record) {
  const { tenantId, id, status, version, createdAt, payload } = row;
  const {
    grantName,
    sdkLanguage,
    contractVersion,
    scopes,
    keyPrefix,
    schemaChecksum,
    sdkChecksum,
  } = payload;
  return {
    tenantId,
    id,
    status,
    version,
    createdAt,
    payload: {
      grantName,
      sdkLanguage,
      contractVersion,
      scopes,
      keyPrefix,
      schemaChecksum,
      sdkChecksum,
    },
  };
}
function intact(row: Batch4Record) {
  const { tenantId, idempotencyKey, status, version, payload } = row;
  return (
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

export function sdkHandlers(getDeps: () => Promise<Batch4HandlerDeps>) {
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
        const grantId = url.searchParams.get("grant");
        const token = headers.get("x-sdk-key");
        if (grantId !== null || token !== null) {
          if (
            !z.uuid().safeParse(grantId).success ||
            !grantId ||
            !token ||
            !/^r11_v1_[0-9a-f]{64}$/.test(token)
          )
            return error(403, "INVALID_GRANT");
          const row = await repo.lockGrant(tenantId, grantId);
          if (
            !row ||
            row.tenantId !== tenantId ||
            row.payload.issuer !== actorId ||
            row.status !== "frozen" ||
            !intact(row) ||
            row.payload.schemaChecksum !== manifest.schemaChecksum ||
            typeof row.payload.lookupHash !== "string" ||
            !constantTimeEqualHex(row.payload.lookupHash, sha256Hex(token))
          )
            return error(403, "INVALID_GRANT");
          const scope = url.searchParams.get("scope");
          if (
            scope &&
            (!Array.isArray(row.payload.scopes) ||
              !row.payload.scopes.includes(scope))
          )
            return error(403, "SCOPE_DENIED");
          return json({ tenantId, grant: view(row), manifest }, 200);
        }
        const rows = await repo.listByTenant(feature, tenantId);
        return history(
          rows
            .filter((row) => row.payload.issuer === actorId && intact(row))
            .map(view),
        );
      }
      if (operation === "POST") {
        const parsed = F16CreateSchema.safeParse(await read());
        const key = headers.get("idempotency-key")?.trim();
        if (!parsed.success || !key || !/^[!-~]{1,255}$/.test(key))
          return error(400, "INVALID_GRANT");
        const grant = buildFrozenSdkGrant(parsed.data);
        const digest = canonicalChecksum({
          actorId,
          tenantId,
          input: parsed.data,
        });
        const { record, replayed } = await repo.create(feature, {
          tenantId,
          idempotencyKey: key,
          status: "frozen",
          payload: { ...grant.payload, digest, issuer: actorId },
        });
        if (
          record.status !== "frozen" ||
          record.payload.digest !== digest ||
          record.payload.issuer !== actorId ||
          !intact(record)
        )
          return error(409, "KEY_CONFLICT");
        if (!replayed) await usage(record.id, 1);
        const cloudEvent = buildBatch4CloudEvent(feature, tenantId, record.id, {
          schemaChecksum: manifest.schemaChecksum,
          status: record.status,
        });
        return json(
          {
            tenantId,
            featureId: meta.featureId,
            record: view(record),
            replayed,
            cloudEvent,
            ...(replayed ? {} : { sdkKey: grant.key }),
          },
          replayed ? 200 : 201,
        );
      }
      const parsed = revoke.safeParse(await read());
      if (!parsed.success) return error(400, "INVALID_REVOCATION");
      const { id, expectedVersion } = parsed.data;
      const row = await repo.lockGrant(tenantId, id);
      if (!row || row.tenantId !== tenantId || row.payload.issuer !== actorId)
        return error(404, "NOT_FOUND");
      if (
        !intact(row) ||
        row.version !== expectedVersion ||
        row.status !== "frozen"
      )
        return error(409, "VERSION_CONFLICT");
      const next = await repo.updateWithOptimisticLock(feature, {
        tenantId,
        id,
        expectedVersion,
        status: "revoked",
        payloadPatch: { lookupHash: null, revokedAt: Date.now() },
      });
      if (!next.ok) return error(409, "VERSION_CONFLICT");
      return json(
        { tenantId, record: view(next.record), usageRefunded: false },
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
