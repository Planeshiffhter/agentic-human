import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  createPgAuthLookup,
  enforceR11AuthGuard,
} from "../auth-guard";
import { canonicalChecksum, getValidatedSigningSecret } from "../crypto";
import { getR11PgExecutor } from "../db";
import { readArtifact } from "../release-artifact";
import { withR11Runtime } from "../runtime";
import { buildCloudEvent, mergeVectorClocks } from "./domain";
import { PgBatch1Repository } from "./repository";
import { roomStream } from "./room-stream";
import { taskPresence } from "./task-presence";
import { documentTicket } from "./document-ticket";

const room = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,80}$/)
  .refine(
    (id) => !id.startsWith("doc-") || z.uuid().safeParse(id.slice(4)).success,
  );
const name = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,96}$/)
  .refine((s) => !Object.hasOwn(Object.prototype, s));
const token = {
  roomId: room,
  sessionId: name,
  tick: z.number().int().positive().max(2147483647),
};
export const heartbeat = z.strictObject({
  ...token,
  schemaVersion: z.literal(1).default(1),
  cursorOffset: z.number().int().min(0).max(10_000_000),
  statusLabel: z.enum(["active", "idle", "co-editing"]).default("co-editing"),
  vectorClock: z
    .record(name, z.number().int().min(0).max(2147483647))
    .refine((c) => Object.keys(c).length <= 50),
});
const leave = z.strictObject(token);
const table = "agentic_human_core_f03_state_f03";
const ttl = 30_000;
const error = (code: string, status = 409) => json({ error: { code } }, status);

async function access(req: Request, tenant: string, id: string) {
  if (!id.startsWith("doc-")) return;
  const ticket = await documentTicket(req, tenant, id.slice(4));
  if (typeof ticket === "number")
    return error("DOCUMENT_ACCESS_REQUIRED", ticket);
}
export function identity(
  tenant: string,
  roomId: string,
  actor: string,
  sessionId: string,
) {
  return canonicalChecksum(["presence-v1", tenant, roomId, actor, sessionId]);
}
function checked(
  payload: Record<string, unknown>,
  sum: string,
  version: number,
  tenant: string,
  id: string,
) {
  return canonicalChecksum({ payload, version, tenant, id }) === sum;
}
async function handle(req: Request) {
  const db = await getR11PgExecutor();
  const lookup = createPgAuthLookup(db);
  const agent = await taskPresence(req, lookup);
  if (typeof agent === "number")
    return error("TASK_DOCUMENT_ACCESS_REQUIRED", agent);
  const auth = await enforceR11AuthGuard(req, {
    lookup: agent?.port ?? lookup,
    signingSecret: getValidatedSigningSecret(),
    requiredRole: req.method === "GET" ? "viewer" : "member",
    targetTenantId: new URL(req.url).searchParams.get("tenantId") ?? undefined,
  });
  if (!auth.ok) return auth.response;
  const { tenantId } = auth.principal;
  const actorId = agent ? "agent/" + agent.agentId : auth.principal.actorId;
  const authorize = (roomId: string) =>
    agent
      ? roomId === agent.roomId
        ? undefined
        : error("DOCUMENT_ACCESS_REQUIRED", 403)
      : access(req, tenantId, roomId);
  if (req.method === "GET") {
    const parsed = room.safeParse(
      new URL(req.url).searchParams.get("roomId") ?? "room-main",
    );
    if (!parsed.success) return error("INVALID_ROOM", 400);
    const roomId = parsed.data;
    const denied = await authorize(roomId);
    if (denied) return denied;
    const snapshot = async () => {
      const rows = await db.query<{
        id: string;
        payload_json: Record<string, unknown>;
        audit_checksum: string;
        version: number;
      }>(
        `SELECT id,payload_json,audit_checksum,version FROM ${table}
     WHERE tenant_id=$1 AND status='active' AND deleted_at IS NULL AND payload_json->>'roomId'=$2
     AND payload_json->>'protocol'='awareness-v1' AND updated_at>clock_timestamp()-interval '30 seconds'
     AND (payload_json->>'expiresAt')::bigint>extract(epoch from clock_timestamp())*1000
     ORDER BY updated_at DESC,id LIMIT 251`,
        [tenantId, roomId],
      );
      if (rows.rows.length > 250) throw Error("Room capacity exceeded");
      return rows.rows.map(
        ({ id, payload_json: p, audit_checksum: sum, version }) => {
          if (!checked(p, sum, version, tenantId, id))
            throw Error("Invalid presence receipt");
          return {
            id,
            version,
            sessionId: p.sessionId,
            actorId: p.actorId,
            actorType: p.actorType ?? "member",
            tick: p.tick,
            cursorOffset: p.cursorOffset,
            statusLabel: p.statusLabel,
            expiresAt: p.expiresAt,
            vectorClock: p.vectorClock,
            auditChecksum: sum,
          };
        },
      );
    };
    if (req.headers.get("accept")?.includes("text/event-stream"))
      return roomStream(
        canonicalChecksum(["f03", tenantId, roomId]),
        req.signal,
        snapshot,
      );
    return json(
      { featureId: "R11-F03", roomId, tenantId, items: await snapshot(), ttl },
      200,
    );
  }
  if (req.method === "PATCH") return error("USE_HEARTBEAT", 405);
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key) return error("MISSING_IDEMPOTENCY_KEY", 400);
  const body = await readArtifact(req);
  const parsed = z.union([heartbeat, leave]).safeParse(body);
  if (
    !parsed.success ||
    (req.method === "DELETE") === "cursorOffset" in parsed.data
  )
    return error("INVALID_PRESENCE", 400);
  const update = parsed.data;
  const { roomId, sessionId, tick } = update;
  const denied = await authorize(roomId);
  if (denied) return denied;
  const id = identity(tenantId, roomId, actorId, sessionId);
  const channel = canonicalChecksum(["f03", tenantId, roomId]);
  const repo = new PgBatch1Repository(db);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "awareness/" + channel,
  ]);
  const prev = await repo.getById("f03", tenantId, id);
  const digest = canonicalChecksum([actorId, key, req.method, update]);
  const keyHash = canonicalChecksum(key);
  if (prev) {
    const p = prev.payloadJson;
    if (!checked(p, prev.auditChecksum, prev.version, tenantId, id))
      return error("INVALID_RECEIPT");
    if (p.digest === digest)
      return json({ item: prev, idempotentReplay: true }, 200);
    if (p.keyHash === keyHash) return error("IDEMPOTENCY_CONFLICT");
    if (Number(p.tick) >= tick || prev.status === "left")
      return error("STALE_SESSION");
  }
  const active = "cursorOffset" in update;
  const clock = await db.query<{ ms: string }>(
    "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint AS ms",
  );
  const now = Number(clock.rows[0]!.ms);
  if (active && (!prev || Number(prev.payloadJson.expiresAt) <= now)) {
    const size = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id=$1 AND status='active'
   AND payload_json->>'roomId'=$2 AND payload_json->>'protocol'='awareness-v1'
   AND deleted_at IS NULL AND (payload_json->>'expiresAt')::bigint>$3`,
      [tenantId, roomId, now],
    );
    if (size.rows[0]!.n >= 250) return error("ROOM_FULL", 429);
  }
  const old = (prev?.payloadJson.vectorClock ?? {}) as Record<string, number>;
  const vectorClock = active
    ? mergeVectorClocks(old, { ...update.vectorClock, [sessionId]: tick })
    : {};
  if (Object.keys(vectorClock).length > 50)
    return error("CLOCK_TOO_LARGE", 400);
  // A leave may overtake the initial POST. A tombstone prevents resurrection.
  const payloadJson = {
    ...update,
    protocol: "awareness-v1",
    digest,
    keyHash,
    actorId,
    actorType: agent ? "agent" : "member",
    vectorClock,
    expiresAt: active ? now + ttl : now,
  };
  const status = active ? "active" : "left";
  const version = (prev?.version ?? 0) + 1;
  const auditChecksum = canonicalChecksum({
    payload: payloadJson,
    version,
    tenant: tenantId,
    id,
  });
  const state = { tenantId, id, status, payloadJson, auditChecksum };
  const saved = prev
    ? await repo.updateWithOptimisticLock("f03", {
        ...state,
        expectedVersion: prev.version,
      })
    : {
        ok: true as const,
        record: await repo.create("f03", { ...state, idempotencyKey: id }),
      };
  if (!saved.ok) return error("STALE_SESSION");
  await db.query("SELECT pg_notify('r11_rooms',$1)", [channel]);
  return json(
    {
      item: saved.record,
      idempotentReplay: false,
      event: buildCloudEvent("f03", tenantId, id, {
        version,
        status,
        auditChecksum,
      }),
    },
    prev ? 200 : 201,
  );
}
export const presenceRoutes: Record<
  "GET" | "POST" | "PATCH" | "DELETE",
  (request: Request) => Promise<Response>
> = withR11Runtime("f03", {
  GET: handle,
  POST: handle,
  PATCH: handle,
  DELETE: handle,
});
