import { expect, it, vi } from "vitest";
import { canonicalChecksum, hmacSha256Hex } from "../crypto";
import { signWorkflowOutboxPayload } from "./domain";
import { deliver, envelope } from "./outbox";
const id = "4a114698-4a7d-4c77-b588-78d42b15fa55";
const secret = "local".repeat(10),
  key = "fixture".repeat(6),
  origin = "https://collector.example.test";
const type = "com.kestrel.r11.workflow.done.v1";
const data = {
  tenantId: "a",
  idempotencyKey: "fixture",
  status: "retrying",
  version: 2,
  payload: {
    workflowId: "example",
    partition: 1,
    eventData: { ok: true },
    eventType: type,
    outboxEventId: id,
    deliverySignature: signWorkflowOutboxPayload("a", id, type, secret),
  },
};
const row = {
  ...data,
  id: "outbox",
  auditChecksum: canonicalChecksum(data),
  createdAt: "2026-12-01T12:00:00Z",
  updatedAt: "2026-12-01T12:01:00Z",
};
const ack = {
  source: "urn:kestrel:r11:workspace:a",
  eventId: id,
  receiptId: "r-1",
  acknowledged: true,
};
const signal = new AbortController().signal;
it("keeps the event and its signature stable across attempts", async () => {
  const event = envelope(row, secret);
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(Error("ack lost"))
    .mockResolvedValueOnce(Response.json(ack));
  const config = { origin, key, fetcher };
  await expect(deliver(row, secret, signal, config)).rejects.toThrow();
  const next = {
    ...data,
    version: 3,
    payload: { ...data.payload, retryAttempt: 2 },
  };
  expect(
    await deliver(
      { ...row, ...next, auditChecksum: canonicalChecksum(next) },
      secret,
      signal,
      config,
    ),
  ).toBe("r-1");
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toEqual(origin + "/v1/events");
    expect(init?.body).toBe(JSON.stringify(event));
    const headers = new Headers(init?.headers);
    expect(headers.get("idempotency-key")).toBe(id);
    expect(headers.get("x-r11-signature")).toBe(
      "sha256=" + hmacSha256Hex(JSON.stringify(event), key),
    );
  }
});
it("rejects corrupt, wrong-workspace, expired and unconfirmed deliveries", async () => {
  const fetcher = vi.fn<typeof fetch>();
  const config = { origin, key, fetcher };
  expect(() => envelope({ ...row, version: 4 }, secret)).toThrow();
  expect(() => envelope(row, "wrong")).toThrow();
  for (const value of ["http://remote.example.test", origin + "/anything"]) {
    await expect(
      deliver(row, secret, signal, { ...config, origin: value }),
    ).rejects.toThrow();
  }
  await expect(
    deliver(row, secret, AbortSignal.abort(), config),
  ).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  for (const response of [
    new Response(null, { status: 503 }),
    Response.json({ ...ack, source: "other" }),
    Response.json({ ...ack, acknowledged: false }),
    new Response(" ".repeat(4097)),
    Response.json({ ...ack, eventId: "other" }),
  ]) {
    fetcher.mockResolvedValueOnce(response);
    await expect(deliver(row, secret, signal, config)).rejects.toThrow();
  }
});
