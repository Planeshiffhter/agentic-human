import { z } from "zod";
import {
  createNoStoreJsonResponse as json,
  type AuthenticatedPrincipal,
} from "../auth-guard";
import { canonicalChecksum } from "../crypto";
import { buildBatch2CloudEvent } from "./domain";
import { type PgBatch2Repository, type Batch2Record } from "./repository";
import {
  configFor,
  seal,
  signed,
  verifyRecipient,
  deliver,
  handoff,
  DeliveryConflict,
} from "./handoff-forge";
export const transferPrefix = "handoff/";
const error = (code: string, status: number) =>
  json({ error: { code } }, status);
const confirm = z.strictObject({
  schemaVersion: z.literal(1),
  action: z.literal("deliver"),
  id: z.uuid(),
  expectedVersion: z.literal(1),
});
function checked(row: Batch2Record) {
  const { tenantId, idempotencyKey, status, payload, version } = row;
  return (
    row.auditChecksum ===
    canonicalChecksum({ tenantId, idempotencyKey, status, payload, version })
  );
}
function result(record: Batch2Record, replayed: boolean, status = 200) {
  return json(
    {
      featureId: "R11-F06",
      tenantId: record.tenantId,
      record,
      replayed,
      cloudEvent: buildBatch2CloudEvent("f06", record.tenantId, record.id, {
        status: record.status,
        version: record.version,
        replayed,
      }),
    },
    status,
  );
}
export async function transfer(
  req: Request,
  raw: unknown,
  actor: AuthenticatedPrincipal,
  repo: PgBatch2Repository,
) {
  const { tenantId, actorId } = actor;
  if (!actor.roles.some((r) => r === "owner" || r === "admin"))
    return error("ADMIN_REQUIRED", 403);
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key) return error("IDEMPOTENCY_KEY_REQUIRED", 400);
  const deliveryId = canonicalChecksum(["r11-handoff-v1", tenantId, key]);
  const idempotencyKey = transferPrefix + deliveryId;
  if (req.method === "POST") {
    const draft = handoff.safeParse(raw);
    if (!draft.success) return error("INVALID_HANDOFF", 400);
    const config = configFor(tenantId, draft.data);
    if (!config) return error("UNAUTHORIZED_REPOSITORY", 403);
    const body = {
      workspace: tenantId,
      actor: actorId,
      deliveryId,
      input: draft.data,
    };
    const { record, replayed } = await repo.create("f06", {
      tenantId,
      idempotencyKey,
      status: "queued",
      payload: { protocol: "handoff-v1", transfer: seal(body, config.key) },
    });
    if (
      !checked(record) ||
      !verifyRecipient(record.payload.transfer, body, config.key)
    )
      return error("IDEMPOTENCY_CONFLICT", 409);
    return result(record, replayed, replayed ? 200 : 201);
  }
  const op = confirm.safeParse(raw);
  if (!op.success) return error("INVALID_CONFIRMATION", 400);
  const record = await repo.lockHandoff(tenantId, idempotencyKey);
  if (!record || record.id !== op.data.id) return error("NOT_FOUND", 404);
  const payload = signed.safeParse(record.payload.transfer);
  if (!checked(record) || !payload.success) return error("BAD_RECEIPT", 409);
  const input = payload.data.body.input;
  const config = configFor(tenantId, input);
  if (!config) return error("UNAUTHORIZED_REPOSITORY", 403);
  const expected = { workspace: tenantId, actor: actorId, deliveryId, input };
  if (!verifyRecipient(payload.data, expected, config.key))
    return error("BAD_SIGNATURE", 403);
  if (record.status === "delivered" && record.version === 2)
    return result(record, true);
  if (record.status !== "queued" || record.version !== op.data.expectedVersion)
    return error("STALE_HANDOFF", 409);
  const start = performance.now();
  try {
    const receipt = await deliver(payload.data, config, req.signal);
    const saved = await repo.updateWithOptimisticLock("f06", {
      tenantId,
      id: record.id,
      expectedVersion: record.version,
      status: "delivered",
      payloadPatch: { receipt },
      confirmHandoff: true,
    });
    if (!saved.ok) return error("STALE_HANDOFF", 409);
    await repo.appendUsageLedger({
      tenantId,
      actorId,
      operation: "PATCH",
      featureId: "R11-F06",
      recordId: record.id,
      unitsConsumed: 1,
      latencyMs: Math.round(performance.now() - start),
    });
    return result(saved.record, false);
  } catch (err) {
    if (err instanceof DeliveryConflict)
      return error("DESTINATION_CONFLICT", 409);
    return json({ error: { code: "DELIVERY_UNCONFIRMED" } }, 503, {
      "retry-after": "5",
    });
  }
}
