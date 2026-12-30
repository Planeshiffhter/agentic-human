import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  createPgAuthLookup,
  enforceR11AuthGuard,
} from "../auth-guard";
import {
  canonicalChecksum,
  getValidatedSigningSecret,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import { getR11PgExecutor } from "../db";
import { withR11Runtime } from "../runtime";
import { readArtifact } from "../release-artifact";
import { buildCloudEvent } from "./domain";
import { PgBatch1Repository } from "./repository";
import { roomStream } from "./room-stream";

const id = z.uuid();
const base = {
  id,
  schemaVersion: z.literal(1),
  expectedVersion: z.number().int().positive(),
  workerId: z.string().regex(/^[A-Za-z0-9._-]{1,96}$/),
};
const operation = z.union([
  z.strictObject({ ...base, action: z.literal("claim") }),
  z.strictObject({
    ...base,
    action: z.enum(["renew", "complete", "release"]),
    leaseToken: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
const lease = z.strictObject({
  owner: z.string(),
  workerId: z.string(),
  expiresAt: z.number().int(),
  tokenDigest: z.string(),
  fence: z.number().int().positive(),
});
type Lease = z.infer<typeof lease>;
type Operation = z.infer<typeof operation>;
const table = "agentic_human_core_f02_state_f02";
const reject = (code: string, status = 409) =>
  json({ error: { code } }, status);
const ttl = 30000;

// Only the claimant sees the token. Fencing distinguishes a restarted
// worker even if it reuses the same name and workspace credentials.
export function transition(
  op: Operation,
  now: number,
  owner: string,
  current: Lease | null,
  claimToken: string,
  status: string,
) {
  if (op.action === "claim") {
    if (
      status !== "queued" &&
      (status !== "active" || !current || current.expiresAt > now)
    )
      return "UNAVAILABLE";
    return {
      owner,
      workerId: op.workerId,
      tokenDigest: sha256Hex(claimToken),
      fence: op.expectedVersion + 1,
      expiresAt: now + ttl,
    };
  }
  if (!current || status !== "active" || current.expiresAt <= now)
    return "EXPIRED";
  if (
    current.owner !== owner ||
    current.workerId !== op.workerId ||
    current.tokenDigest !== sha256Hex(op.leaseToken)
  )
    return "NOT_HOLDER";
  return op.action === "renew" ? { ...current, expiresAt: now + ttl } : null;
}

async function handle(req: Request) {
  const db = await getR11PgExecutor();
  const secret = getValidatedSigningSecret();
  const remove = req.method === "DELETE";
  const auth = await enforceR11AuthGuard(req, {
    lookup: createPgAuthLookup(db),
    signingSecret: secret,
    requiredRole: remove
      ? "admin"
      : req.method === "GET"
        ? "viewer"
        : "operator",
  });
  if (!auth.ok) return auth.response;
  const { tenantId, actorId } = auth.principal;
  const repo = new PgBatch1Repository(db);
  if (req.method === "GET") {
    const url = new URL(req.url);
    const pool = url.searchParams.get("pool");
    if (pool !== null && (!pool.trim() || pool.length > 100))
      return reject("INVALID_POOL", 400);
    if (
      url.searchParams.has("tenantId") &&
      url.searchParams.get("tenantId") !== tenantId
    )
      return reject("TENANT_MISMATCH", 403);
    const snapshot = () =>
      pool
        ? repo.availableTasks(tenantId, pool)
        : repo.listByTenant("f02", tenantId);
    if (req.headers.get("accept")?.includes("text/event-stream"))
      return roomStream("f02/" + tenantId, req.signal, snapshot);
    return json(
      {
        featureId: "R11-F02",
        schemaVersion: 1,
        tenantId,
        items: await snapshot(),
        degradedMode: false,
      },
      200,
    );
  }
  const body = await readArtifact(req);
  const parsed = z.union([operation, z.strictObject({ id })]).safeParse(body);
  if (!parsed.success || remove === "action" in parsed.data)
    return reject("INVALID_COMMAND", 400);
  const taskId = parsed.data.id;
  // Serialize admission and capacity accounting on this workspace transaction.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "task-board/" + tenantId,
  ]);
  const item = await repo.getById("f02", tenantId, taskId);
  if (!item) return reject("NOT_FOUND", 404);
  const { payloadJson: payload, status, version } = item;
  const digest = canonicalChecksum({
    featureId: "R11-F02",
    tenantId,
    recordId: taskId,
    status,
    prevChecksum: null,
    payloadJson: payload,
    ...(version === 1 ? {} : { version }),
  });
  if (digest !== item.auditChecksum) return reject("INVALID_CHECKSUM");
  const clock = await db.query<{ ms: string }>(
    "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint AS ms",
  );
  const now = Number(clock.rows[0]!.ms);
  const current = payload.lease ? lease.parse(payload.lease) : null;
  if (!("action" in parsed.data)) {
    if (current && current.expiresAt > now) return reject("LEASE_HELD");
    if (!(await repo.softDelete("f02", tenantId, taskId)))
      return reject("NOT_FOUND", 404);
    await repo.notifyBoard(tenantId);
    return json({ deleted: true, id: taskId }, 200);
  }
  const op = parsed.data;
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key) return reject("MISSING_IDEMPOTENCY_KEY", 400);
  const operationKey = canonicalChecksum([actorId, key]);
  const operationDigest = canonicalChecksum(op);
  const token = hmacSha256Hex(
    JSON.stringify([
      "r11-task-lease-v1",
      tenantId,
      actorId,
      taskId,
      op.workerId,
      op.expectedVersion,
      key,
    ]),
    secret,
  );
  const respond = (row: typeof item, replay: boolean) =>
    json(
      {
        featureId: "R11-F02",
        item: row,
        idempotentReplay: replay,
        ...(op.action === "claim" ? { leaseToken: token } : {}),
        event: buildCloudEvent("f02", tenantId, taskId, {
          action: op.action,
          version: row.version,
          auditChecksum: row.auditChecksum,
        }),
      },
      200,
    );
  if (payload.operationKey === operationKey) {
    if (payload.operationDigest !== operationDigest)
      return reject("IDEMPOTENCY_CONFLICT");
    if (
      current &&
      (current.expiresAt <= now ||
        (op.action === "claim" && current.tokenDigest !== sha256Hex(token)))
    )
      return reject("EXPIRED");
    return respond(item, true);
  }
  if (version !== op.expectedVersion) return reject("STALE_VERSION");
  const next = transition(op, now, actorId, current, token, status);
  if (typeof next === "string")
    return reject(next, next === "NOT_HOLDER" ? 403 : 409);
  if (op.action === "claim") {
    const counts = await db.query<{ n: number; cap: number | null }>(
      `SELECT count(*)::int AS n, min((payload_json->>'maxConcurrency')::int) AS cap FROM ${table}
   WHERE tenant_id=$1 AND status='active' AND deleted_at IS NULL AND payload_json->>'agentPool'=$2
   AND (payload_json->'lease'->>'expiresAt')::bigint>$3`,
      [tenantId, payload.agentPool, now],
    );
    const { n, cap } = counts.rows[0]!;
    if (n >= Math.min(Number(payload.maxConcurrency), cap ?? 64))
      return reject("POOL_AT_CAPACITY", 429);
  }
  const nextStatus = next
    ? "active"
    : op.action === "complete"
      ? "completed"
      : "queued";
  const payloadJson = {
    ...payload,
    lease: next,
    operationKey,
    operationDigest,
    lastAction: op.action,
  };
  const auditChecksum = canonicalChecksum({
    featureId: "R11-F02",
    tenantId,
    recordId: taskId,
    status: nextStatus,
    payloadJson,
    version: version + 1,
    prevChecksum: null,
  });
  const saved = await repo.updateWithOptimisticLock("f02", {
    tenantId,
    id: taskId,
    expectedVersion: version,
    payloadJson,
    auditChecksum,
    status: nextStatus,
  });
  if (!saved.ok) return reject("STALE_VERSION");
  await repo.notifyBoard(tenantId);
  return respond(saved.record, false);
}
export const taskCommands: Record<
  "GET" | "POST" | "PATCH" | "DELETE",
  (request: Request) => Promise<Response>
> = withR11Runtime("f02", {
  GET: handle,
  POST: async () => reject("METHOD", 405),
  PATCH: handle,
  DELETE: handle,
});
