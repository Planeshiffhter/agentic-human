import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
} from "../crypto";
import { signWorkflowOutboxPayload } from "./domain";
import type { Batch3Record } from "./repository";

const wire = z.object({
  workflowId: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
  outboxEventId: z.uuid(),
  partition: z.number().int().min(0).max(255),
  eventType: z
    .string()
    .regex(/^com\.kestrel\.r11\.[a-z0-9_.-]{1,170}\.v[1-9][0-9]*$/),
  eventData: z.record(z.string(), z.json()),
  deliverySignature: z.string().regex(/^[a-f0-9]{64}$/),
});

export function envelope(row: Batch3Record, secret: string) {
  const { tenantId, idempotencyKey, payload, status, version } = row;
  if (
    row.auditChecksum !==
    canonicalChecksum({ tenantId, idempotencyKey, payload, status, version })
  )
    throw Error("Invalid outbox checksum");
  const item = wire.parse(payload);
  const {
    workflowId,
    outboxEventId: id,
    partition,
    eventType: type,
    eventData: data,
    deliverySignature,
  } = item;
  if (
    !constantTimeEqualHex(
      deliverySignature,
      signWorkflowOutboxPayload(tenantId, id, type, secret),
    )
  )
    throw Error("Invalid event");
  return {
    specversion: "1.0",
    id,
    source: "urn:kestrel:r11:workspace:" + encodeURIComponent(tenantId),
    subject: workflowId,
    time: row.createdAt,
    type,
    partition,
    datacontenttype: "application/json",
    data,
  };
}

const receipt = z.strictObject({
  eventId: z.uuid(),
  acknowledged: z.literal(true),
  receiptId: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
  source: z.string().min(1).max(512),
});
export async function deliver(
  row: Batch3Record,
  secret: string,
  signal: AbortSignal,
  config = {
    origin: process.env.R11_R03_ORIGIN ?? "",
    key: process.env.R11_R03_WEBHOOK_KEY ?? "",
    fetcher: globalThis.fetch,
  },
) {
  const { origin, key, fetcher } = config;
  const target = new URL(origin);
  if (
    target.origin !== origin ||
    !(
      target.protocol === "https:" ||
      (target.protocol === "http:" && target.hostname === "127.0.0.1")
    ) ||
    key.length < 32
  )
    throw Error("R03 configuration");
  const event = envelope(row, secret);
  const body = JSON.stringify(event);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(1500)]);
  deadline.throwIfAborted();
  const response = await fetcher(origin + "/v1/events", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal: deadline,
    headers: {
      "content-type": "application/cloudevents+json",
      "idempotency-key": event.id,
      "x-r11-signature": "sha256=" + hmacSha256Hex(body, key),
    },
    body,
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw Error("No R03 acknowledgement");
  }
  const reader = response.body.getReader();
  let text = "",
    total = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((total += value.length) > 4096) throw Error("Invalid receipt");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  deadline.throwIfAborted();
  const ack = receipt.parse(JSON.parse(text + decoder.decode()));
  if (ack.eventId !== event.id || ack.source !== event.source)
    throw Error("Unexpected R03 acknowledgement");
  return ack.receiptId;
}
