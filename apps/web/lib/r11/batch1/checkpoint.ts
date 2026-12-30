import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  createPgAuthLookup,
  enforceR11AuthGuard,
} from "../auth-guard";
import { canonicalChecksum, getValidatedSigningSecret } from "../crypto";
import { setTimeout as delay } from "node:timers/promises";
import { recordFailure } from "../admission";
import { getR11PgExecutor, requestScope } from "../db";
import { digest } from "../release-artifact";
import { F01CreateSchema, buildCloudEvent, validateAcyclicDag } from "./domain";
import { documentTicket } from "./document-ticket";
import { PgBatch1Repository } from "./repository";
import { roomStream } from "./room-stream";

const schema = z.strictObject({
  schemaVersion: z.literal(1),
  roomId: z.uuid(),
  documentTitle: z.string().trim().min(1).max(200),
  nodes: F01CreateSchema.shape.nodes.refine(
    (nodes) => new Set(nodes).size === nodes.length,
  ),
  edges: F01CreateSchema.shape.edges,
});
const proof = z.strictObject({
  document: z.string(),
  revision: z.number().int().nonnegative(),
  bytes: z.number().int().positive(),
  stateSha256: digest,
  stateVectorHex: z
    .string()
    .max(65536)
    .regex(/^(?:[0-9a-f]{2})+$/),
});
const reject = (code: string, status: number) =>
  json({ error: { code } }, status);
function checksum(
  tenantId: string,
  id: string,
  payload: Record<string, unknown>,
) {
  return canonicalChecksum({
    feature: "R11-F01",
    tenantId,
    id,
    payload,
    status: "saved",
  });
}

// Called in the same R11 request transaction as the legacy DAG operations.
// Live checkpoints are a separate immutable namespace, authorized per document.
export async function documentCheckpoint(req: Request, raw?: unknown) {
  const db = await getR11PgExecutor();
  const auth = await enforceR11AuthGuard(req, {
    lookup: createPgAuthLookup(db),
    signingSecret: getValidatedSigningSecret(),
    requiredRole: req.method === "GET" ? "viewer" : "member",
  });
  if (!auth.ok) return auth.response;
  const { tenantId, actorId } = auth.principal;
  const key = req.headers.get("idempotency-key")?.trim();
  if (req.method === "POST" && !key)
    return reject("MISSING_IDEMPOTENCY_KEY", 400);
  const command = req.method === "GET" ? null : schema.safeParse(raw);
  if (command && !command.success) return reject("INVALID_CHECKPOINT", 400);
  const input = command?.data;
  const room = z
    .uuid()
    .safeParse(input?.roomId ?? new URL(req.url).searchParams.get("roomId"));
  if (!room.success) return reject("INVALID_ROOM_ID", 400);
  const roomId = room.data;
  const graph = input ? validateAcyclicDag(input.nodes, input.edges) : null;
  if (graph && !graph.valid) return reject("CYCLIC_DAG", 400);
  const ticket = await documentTicket(req, tenantId, roomId);
  if (typeof ticket === "number")
    return reject(
      ticket === 403 ? "DOCUMENT_ACCESS_DENIED" : "COLLAB_UNAVAILABLE",
      ticket,
    );
  const channel = canonicalChecksum(["f01", tenantId, roomId]);
  const snapshot = async () => {
    const { rows } = await db.query<{
      id: string;
      payload_json: Record<string, unknown>;
      audit_checksum: string;
    }>(
      `SELECT id,payload_json,audit_checksum FROM agentic_human_core_f01_state_f01
         WHERE tenant_id=$1 AND deleted_at IS NULL AND status='saved'
         AND payload_json->>'roomId'=$2 ORDER BY created_at DESC,id LIMIT 25`,
      [tenantId, roomId],
    );
    return rows.map(
      ({ id, payload_json: payloadJson, audit_checksum: auditChecksum }) => {
        if (checksum(tenantId, id, payloadJson) !== auditChecksum)
          throw Error("Checkpoint checksum mismatch");
        return { id, payloadJson, auditChecksum, status: "saved" };
      },
    );
  };
  if (!input || !key || !graph) {
    if (req.headers.get("accept")?.includes("text/event-stream"))
      return roomStream(channel, req.signal, snapshot);
    return json(
      { schemaVersion: 1, roomId, tenantId, items: await snapshot() },
      200,
    );
  }
  const repo = new PgBatch1Repository(db);
  const requestDigest = canonicalChecksum([actorId, input]);
  const idempotencyKey = "checkpoint/" + key;
  const existing = await repo.findByIdempotencyKey(
    "f01",
    tenantId,
    idempotencyKey,
  );
  if (existing) {
    if (
      existing.payloadJson.requestDigest !== requestDigest ||
      existing.auditChecksum !==
        checksum(tenantId, existing.id, existing.payloadJson)
    )
      return reject("IDEMPOTENCY_CONFLICT", 409);
    return json({ item: existing, idempotentReplay: true }, 200);
  }
  // Only a freshly authorized document can reveal a previous revision.
  // The fallback never acknowledges a new save or consumes its retry key.
  async function unavailable() {
    const previous = (await snapshot())[0] ?? null;
    const scope = requestScope.getStore()?.admissionKey;
    if (scope) await recordFailure(scope);
    return json(
      {
        error: {
          code: "OWN06_PROVIDER_UNAVAILABLE",
          retryable: true,
          degraded_fallback_used: previous !== null,
          correlation_id: randomUUID(),
        },
        lastVerified: previous,
      },
      503,
      { "retry-after": "1" },
    );
  }
  const origin = process.env.R11_COLLAB_ORIGIN;
  if (
    !origin ||
    !/^https?:\/\//.test(origin) ||
    URL.parse(origin)?.origin !== origin
  )
    return unavailable();
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(350)]);
  let result: Response;
  try {
    const send = () =>
      fetch(origin + "/internal/checkpoint", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: {
          authorization: "Bearer " + ticket.token,
          "x-workspace-id": tenantId,
          "x-document": ticket.document,
        },
      });
    result = await send();
    for (
      let n = 0;
      n < 3 && (result.status === 429 || result.status >= 500);
      n++
    ) {
      await result.body?.cancel();
      if (result.headers.has("retry-after")) return unavailable();
      await delay((8 << n) * (0.5 + Math.random() / 2), undefined, { signal });
      result = await send();
    }
  } catch {
    if (req.signal.aborted) throw req.signal.reason;
    return unavailable();
  }
  if (result.status === 409) return reject("EDITS_IN_FLIGHT", 409);
  if (result.status === 401 || result.status === 403)
    return reject("DOCUMENT_ACCESS_DENIED", 403);
  if (!result.ok) return unavailable();
  const saved = proof.safeParse(await result.json().catch(() => null));
  if (!saved.success || saved.data.document !== ticket.document)
    return unavailable();
  const id = "checkpoint/" + randomUUID();
  const payloadJson = {
    ...input,
    ...saved.data,
    requestDigest,
    createdBy: actorId,
    topologicalOrder: graph.topologicalOrder,
  };
  const auditChecksum = checksum(tenantId, id, payloadJson);
  const item = await repo.create("f01", {
    tenantId,
    id,
    idempotencyKey,
    status: "saved",
    payloadJson,
    auditChecksum,
  });
  await db.query("SELECT pg_notify('r11_rooms',$1)", [channel]);
  return json(
    {
      item,
      idempotentReplay: false,
      event: buildCloudEvent("f01", tenantId, id, {
        roomId,
        auditChecksum,
        revision: saved.data.revision,
      }),
    },
    201,
  );
}
