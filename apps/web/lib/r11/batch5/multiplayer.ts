import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { recordFailure } from "../admission";
import { createNoStoreJsonResponse as json, enforceR11AuthGuard } from "../auth-guard";
import { documentTicket } from "../batch1/document-ticket";
import { roomStream } from "../batch1/room-stream";
import { canonicalChecksum } from "../crypto";
import { requestScope } from "../db";
import { BATCH5_FEATURES, buildBatch5CloudEvent, F22CreateSchema } from "./domain";
import type { Batch5Record } from "./repository";
import type { Batch5HandlerDeps } from "./route-factory";

const change = F22CreateSchema.extend({ id: z.uuid(), expectedVersion: z.int().positive() });
const patch = change.extend({ status: z.enum(["saved", "archived"]) });
const proof = z.strictObject({
  document: z.string(),
  revision: z.int().nonnegative(),
  bytes: z.int().positive(),
  stateSha256: z.string().regex(/^[0-9a-f]{64}$/),
  stateVectorHex: z.string().max(65536).regex(/^(?:[0-9a-f]{2})+$/),
});
const { featureId, contract } = BATCH5_FEATURES.f22;
const reject = (code: string, status: number) => json({ error: { code } }, status);

function receipt(row: Batch5Record) {
  const { id, tenantId, idempotencyKey, status, payload, version, auditChecksum } = row;
  if (canonicalChecksum({ tenantId, idempotencyKey, status, payload, version }) !== auditChecksum)
    throw new Error("Invalid snapshot checksum");
  return { id, tenantId, status, payload, version, auditChecksum };
}

// This is the same autosave barrier as the sync hub. Never send browser cookies
// to the collaboration server or accept client-provided vectors as evidence.
async function save(request: Request, tenant: string, ticket: { document: string; token: string }) {
  const origin = process.env.R11_COLLAB_ORIGIN;
  if (!origin || !/^https?:\/\//.test(origin) || URL.parse(origin)?.origin !== origin) return null;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3500)]);
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await fetch(origin + "/internal/checkpoint", {
        method: "POST", redirect: "error", cache: "no-store", signal,
        headers: {
          authorization: "Bearer " + ticket.token,
          "x-workspace-id": tenant, "x-document": ticket.document,
        },
      });
      if (response.status === 200) {
        const result = proof.safeParse(await response.json());
        return result.success && result.data.document === ticket.document ? result.data : null;
      }
      await response.body?.cancel();
      if ([401, 403, 404].includes(response.status)) return 403;
      if (response.status === 409) return 409;
      if ((response.status !== 429 && response.status < 500) || response.headers.has("retry-after")) return null;
      if (attempt < 3) await delay((20 << attempt) * (0.5 + Math.random()), undefined, { signal });
    }
  } catch {
    if (request.signal.aborted) throw request.signal.reason;
  }
  return null;
}

export function multiplayerHandlers(deps: () => Promise<Batch5HandlerDeps>) {
  async function run(req: Request, operation: "GET" | "POST" | "PATCH" | "DELETE") {
    const start = performance.now();
    const { repo, authLookup, signingSecret } = await deps();
    const params = new URL(req.url).searchParams;
    const auth = await enforceR11AuthGuard(req, {
      lookup: authLookup, signingSecret,
      targetTenantId: params.get("tenantId") ?? undefined,
      requiredRole: operation === "GET" ? "viewer" : operation === "DELETE" ? "admin" : "member",
    });
    if (!auth.ok) return auth.response;
    const { tenantId, actorId } = auth.principal;
    const raw = operation === "GET"
      ? { schemaVersion: 1, roomId: params.get("roomId") }
      : await req.json().catch(() => null);
    const parsed = (operation === "PATCH" ? patch : operation === "DELETE" ? change : F22CreateSchema).safeParse(raw);
    if (!parsed.success) return reject("INVALID_ROOM_COMMAND", 400);
    const { roomId } = parsed.data;
    const key = req.headers.get("idempotency-key")?.trim();
    if (operation === "POST" && !key) return reject("MISSING_IDEMPOTENCY_KEY", 400);
    const ticket = await documentTicket(req, tenantId, roomId);
    if (typeof ticket === "number")
      return reject(ticket === 403 ? "DOCUMENT_ACCESS_DENIED" : "COLLAB_UNAVAILABLE", ticket);
    if (operation === "POST" && ticket.aclRevision === undefined)
      return reject("DOCUMENT_ACCESS_UNCONFIRMED", 503);
    const channel = canonicalChecksum(["f22", tenantId, roomId]);
    const list = async () => (await repo.roomSnapshots(tenantId, roomId)).map(receipt);
    async function charge(recordId: string | null) {
      await repo.appendUsageLedger({
        actorId, tenantId, featureId, operation, recordId,
        latencyMs: Math.round(performance.now() - start), unitsConsumed: operation === "GET" ? 0 : 1,
      });
    }
    const meta = { tenantId, roomId, featureId, contract };
    if (operation === "GET") {
      await charge(null);
      if (req.headers.get("accept")?.includes("text/event-stream"))
        return roomStream(channel, req.signal, list);
      return json({ ...meta, records: await list() }, 200);
    }

    let record: Batch5Record;
    if (operation === "POST") {
      const idempotencyKey = canonicalChecksum(["f22", actorId, key]);
      const existing = await repo.findByIdempotencyKey("f22", tenantId, idempotencyKey);
      if (existing) {
        if (existing.payload.roomId !== roomId || existing.status === "deleted")
          return reject("IDEMPOTENCY_CONFLICT", 409);
        return json({ ...meta, record: receipt(existing), replayed: true }, 200);
      }
      const saved = await save(req, tenantId, ticket);
      if (saved === 403) return reject("DOCUMENT_ACCESS_DENIED", 403);
      if (saved === 409) return reject("EDITS_IN_FLIGHT", 409);
      // The autosave may outlast an ACL change. Re-authorize before persisting
      // a receipt or disclosing a previous snapshot on a degraded response.
      const current = await documentTicket(req, tenantId, roomId);
      if (typeof current === "number") return reject("DOCUMENT_ACCESS_UNCONFIRMED", current);
      // Never commit across a permission change, even if access was restored.
      if (current.aclRevision !== ticket.aclRevision) return reject("DOCUMENT_ACCESS_CHANGED", 409);
      if (!saved) {
        const admission = requestScope.getStore()?.admissionKey;
        if (admission) await recordFailure(admission);
        const lastVerified = (await list())[0] ?? null;
        return json({
          error: { code: "OWN06_PROVIDER_UNAVAILABLE", retryable: true,
            degraded_fallback_used: !!lastVerified, correlation_id: randomUUID() },
          lastVerified,
        }, 503, { "retry-after": "1" });
      }
      const result = await repo.create("f22", {
        tenantId, idempotencyKey, status: "saved", payload: { schemaVersion: 1, roomId, ...saved },
      });
      if (result.replayed) return reject("IDEMPOTENCY_CONFLICT", 409);
      record = result.record;
    } else {
      const { id, expectedVersion } = operation === "PATCH" ? patch.parse(raw) : change.parse(raw);
      const [current] = await repo.roomSnapshots(tenantId, roomId, id);
      if (!current) return reject("NOT_FOUND", 404);
      receipt(current);
      const updated = await repo.updateWithOptimisticLock("f22", {
        tenantId, id, expectedVersion, payloadPatch: {},
        status: operation === "DELETE" ? "deleted" : patch.parse(raw).status,
      });
      if (!updated.ok) return reject("VERSION_CONFLICT", 409);
      record = updated.record;
    }
    await charge(record.id);
    await repo.notifyRoom(channel);
    const event = buildBatch5CloudEvent("f22", tenantId, record.id, {
      roomId, version: record.version, status: record.status, revision: record.payload.revision,
    });
    return json({ ...meta, record: receipt(record), replayed: false, event }, operation === "POST" ? 201 : 200);
  }
  return {
    GET: (req: Request) => run(req, "GET"),
    POST: (req: Request) => run(req, "POST"),
    PATCH: (req: Request) => run(req, "PATCH"),
    DELETE: (req: Request) => run(req, "DELETE"),
  };
}
