import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  createPgAuthLookup,
  enforceR11AuthGuard,
} from "../auth-guard";
import {
  canonicalChecksum,
  decryptAes256Gcm,
  encryptAes256Gcm,
  getValidatedSigningSecret,
  hmacSha256Hex,
} from "../crypto";
import { getR11PgExecutor } from "../db";
import { readArtifact } from "../release-artifact";
import { buildBatch2CloudEvent, buildBatch2SseStream } from "./domain";
import { PgBatch2Repository } from "./repository";

const table = "agentic_human_core_f07_state_f07";
const id = z.uuid();
const description = z
  .string()
  .startsWith("v=0")
  .max(65536)
  .refine(
    (s) =>
      /^m=audio /m.test(s) &&
      !/^m=(?!audio |video )/m.test(s) &&
      !s.includes("\0"),
  );
export const pairCommand = z.discriminatedUnion("action", [
  z
    .strictObject({
      schemaVersion: z.literal(1),
      action: z.literal("invite"),
      peerId: id,
      sdp: description,
      mediaMode: z.enum(["voice", "voice+screen"]),
    })
    .refine(
      (x) => /^m=video /m.test(x.sdp) === (x.mediaMode === "voice+screen"),
    ),
  z.strictObject({
    schemaVersion: z.literal(1),
    action: z.literal("answer"),
    sessionId: id,
    expectedVersion: z.literal(1),
    sdp: description,
  }),
  z.strictObject({
    schemaVersion: z.literal(1),
    action: z.literal("leave"),
    sessionId: id,
    expectedVersion: z.number().int().positive(),
  }),
]);
const reject = (code: string, status = 409) =>
  json({ error: { code } }, status);
interface Pair {
  host: string;
  guest: string;
  mediaMode: "voice" | "voice+screen";
  expiresAt: number;
  offer?: string;
  answer?: string;
  inviteDigest: string;
  answerDigest?: string;
  leaveDigest?: string;
}
type Row = {
  id: string;
  version: number;
  status: string;
  payload_json: Pair;
  audit_checksum: string;
};

export async function pairSession(req: Request) {
  const db = await getR11PgExecutor();
  const secret = getValidatedSigningSecret();
  const auth = await enforceR11AuthGuard(req, {
    requiredRole: "member",
    lookup: createPgAuthLookup(db),
    signingSecret: secret,
  });
  if (!auth.ok) return auth.response;
  const { tenantId, actorId } = auth.principal;
  const query = new URL(req.url).searchParams;
  const parsed =
    req.method === "GET"
      ? null
      : pairCommand.safeParse(await readArtifact(req));
  if (parsed && !parsed.success) return reject("INVALID_PAIR_COMMAND", 400);
  const cmd = parsed?.data;
  const key = req.headers.get("idempotency-key")?.trim();
  if (cmd && !key) return reject("MISSING_IDEMPOTENCY_KEY", 400);
  const idem = "pair/" + canonicalChecksum([actorId, key]);
  const digest = canonicalChecksum([actorId, key, cmd ?? null]);
  const inviting = cmd?.action === "invite";
  const sid = inviting
    ? null
    : id.safeParse(cmd?.sessionId ?? query.get("sessionId"));
  if (sid && !sid.success) return reject("INVALID_SESSION", 400);
  const { rows } = await db.query<Row>(
    `SELECT id,status,version,payload_json,audit_checksum FROM ${table}
   WHERE tenant_id=$1 AND idempotency_key LIKE 'pair/%' AND idempotency_key NOT LIKE 'pair/outbox/%' AND ${inviting ? "idempotency_key=$2" : "id=$2"}
   ${cmd ? "FOR UPDATE" : ""}`,
    [tenantId, inviting ? idem : sid?.data],
  );
  const old = rows[0];
  if (!old && !inviting) return reject("ROOM_NOT_FOUND", 404);
  const sessionId = old?.id ?? randomUUID();
  const seal = (status: string, version: number, payload: Pair) =>
    hmacSha256Hex(
      canonicalChecksum([tenantId, sessionId, status, version, payload]),
      secret,
    );
  if (
    old &&
    old.audit_checksum !== seal(old.status, old.version, old.payload_json)
  )
    return reject("INVALID_ROOM_SEAL");
  const room = old?.payload_json;
  if (room && actorId !== room.host && actorId !== room.guest)
    return reject("ROOM_NOT_FOUND", 404);
  const peer = room
    ? room.host === actorId
      ? room.guest
      : room.host
    : inviting
      ? cmd.peerId
      : null;
  if (!peer || peer === actorId) return reject("INVALID_PEER", 400);
  // Recheck both participants on every read. A previous invite grants no workspace privileges.
  const members = await db.query(
    "SELECT user_id FROM member WHERE workspace_id=$1 AND user_id=$2 AND role IN ('member','operator','admin','owner') FOR SHARE",
    [tenantId, peer],
  );
  if (!members.rowCount && cmd?.action !== "leave")
    return reject("PEER_UNAVAILABLE", 403);
  const now = Date.now();
  if (room && room.expiresAt <= now && cmd?.action !== "leave")
    return reject("ROOM_EXPIRED", 410);
  const cipherKey = hmacSha256Hex(
    JSON.stringify(["r11-pair-v1", tenantId, sessionId]),
    secret,
  );
  let version = old?.version ?? 0;
  let status = old?.status ?? "invited";
  let next = room;
  let replayed = false;
  if (inviting) {
    if (room) {
      if (room.inviteDigest !== digest) return reject("IDEMPOTENCY_CONFLICT");
      replayed = true;
    } else {
      next = {
        host: actorId,
        guest: peer,
        mediaMode: cmd.mediaMode,
        expiresAt: now + 120_000,
        offer: encryptAes256Gcm(cmd.sdp, cipherKey),
        inviteDigest: digest,
      };
    }
  } else if (cmd && room) {
    if (cmd.action === "answer" && actorId !== room.guest)
      return reject("GUEST_REQUIRED", 403);
    if (
      digest ===
      (cmd.action === "answer" ? room.answerDigest : room.leaveDigest)
    )
      replayed = true;
    else if (cmd.expectedVersion !== version || status === "ended")
      return reject("STALE_ROOM");
    else if (cmd.action === "answer") {
      if (
        status !== "invited" ||
        /^m=video /m.test(cmd.sdp) !== (room.mediaMode === "voice+screen")
      )
        return reject("MEDIA_MISMATCH");
      status = "connected";
      next = {
        ...room,
        answer: encryptAes256Gcm(cmd.sdp, cipherKey),
        answerDigest: digest,
        expiresAt: now + 30 * 60_000,
      };
    } else {
      status = "ended";
      next = { ...room, leaveDigest: digest };
      delete next.offer;
      delete next.answer;
    }
  }
  if (!next) return reject("ROOM_NOT_FOUND", 404);
  if (cmd && !replayed) version++;
  const checksum = seal(status, version, next);
  if (cmd && !replayed) {
    if (!old) {
      await db.query(
        `INSERT INTO ${table}(id,tenant_id,idempotency_key,status,payload_json,audit_checksum,version) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)`,
        [
          sessionId,
          tenantId,
          idem,
          status,
          JSON.stringify(next),
          checksum,
          version,
        ],
      );
    } else {
      await db.query(
        `UPDATE ${table} SET status=$1,payload_json=$2::jsonb,audit_checksum=$3,version=$4,updated_at=NOW() WHERE tenant_id=$5 AND id=$6`,
        [status, JSON.stringify(next), checksum, version, tenantId, sessionId],
      );
    }
    if (cmd.action === "answer")
      await new PgBatch2Repository(db).appendUsageLedger({
        tenantId,
        featureId: "R11-F07",
        actorId,
        operation: "POST",
        unitsConsumed: 1,
        latencyMs: Date.now() - now,
        recordId: sessionId,
      });
  }
  const state = {
    sessionId,
    version,
    status,
    mediaMode: next.mediaMode,
    expiresAt: next.expiresAt,
    auditChecksum: checksum,
  };
  const event = {
    ...buildBatch2CloudEvent("f07", tenantId, sessionId, state),
    id: checksum,
  };
  // Only the deployment can opt a workspace into deliveries. Keep the
  // notification in the same transaction as the room and any usage charge.
  if (
    cmd &&
    !replayed &&
    process.env.R11_PAIR_WEBHOOK_WORKSPACES?.split(",").includes(tenantId)
  ) {
    const delay = Number(process.env.R11_PAIR_WEBHOOK_DELAY_MS ?? 0);
    if (!Number.isSafeInteger(delay) || delay < 0 || delay > 86_400_000)
      throw new Error("Invalid delivery schedule");
    const seal = hmacSha256Hex(
      canonicalChecksum(["pair/outbox/v1", tenantId, event]),
      secret,
    );
    await db.query(
      `INSERT INTO ${table} (tenant_id,idempotency_key,status,payload_json,audit_checksum,version,updated_at)
       VALUES ($1,$2,'pending',$3::jsonb,$4,1,now()+($5::int * interval '1 millisecond'))`,
      [tenantId, "pair/outbox/" + checksum, JSON.stringify(event), seal, delay],
    );
  }
  if (!cmd && req.headers.get("accept")?.includes("text/event-stream"))
    return buildBatch2SseStream("f07", tenantId, [event]);
  // Keep session descriptions and network candidates out of event streams and lists.
  const remote = actorId === next.host ? next.answer : next.offer;
  return json(
    {
      schemaVersion: 1,
      ...state,
      event,
      replayed,
      ...(!cmd && remote ? { sdp: decryptAes256Gcm(remote, cipherKey) } : {}),
    },
    inviting && !replayed ? 201 : 200,
  );
}
