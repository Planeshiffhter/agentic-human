import { randomUUID } from "node:crypto";
import { expect, it, afterEach, vi } from "vitest";
import type { Pool } from "pg";
import { canonicalChecksum, hmacSha256Hex } from "../crypto";
import { PairDelivery } from "./pair-delivery";
import { buildBatch2CloudEvent } from "./domain";

const config = {
  workspace: randomUUID(),
  endpoint: "https://example.invalid/pair",
  webhookKey: randomUUID(),
  signingKey: randomUUID(),
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("does not accept user information, redirects to untrusted protocols, or shared signing keys", () => {
  for (const endpoint of [
    "file:///test",
    "http://example.invalid",
    "https://user@example.invalid",
    "https://example.invalid?key=bad",
  ]) {
    expect(
      () => new PairDelivery({} as Pool, { ...config, endpoint }),
    ).toThrow();
  }
  expect(
    () =>
      new PairDelivery({} as Pool, {
        ...config,
        webhookKey: config.signingKey,
      }),
  ).toThrow();
});

it("backs off on retryable errors independently of other targets and fences late acknowledgements", async () => {
  const sessionId = randomUUID(),
    id = "a".repeat(64);
  const payload = {
    sessionId,
    version: 1,
    status: "invited",
    mediaMode: "voice",
    expiresAt: Date.now(),
    auditChecksum: id,
  };
  const event = {
    ...buildBatch2CloudEvent("f07", config.workspace, sessionId, payload),
    id,
  };
  const row = {
    id: randomUUID(),
    version: 2,
    payload_json: event,
    idempotency_key: "pair/outbox/" + id,
    audit_checksum: hmacSha256Hex(
      canonicalChecksum(["pair/outbox/v1", config.workspace, event]),
      config.signingKey,
    ),
  };
  const outcomes: { state: string; delay: number }[] = [];
  const db = {
    release: vi.fn(),
    query: async (sql: string, params: string[]) => {
      if (sql.includes("SKIP LOCKED")) return { rows: [row] };
      if (sql.includes("jsonb_to_recordset"))
        outcomes.push(...JSON.parse(params[1]!));
      return { rows: [] };
    },
  };
  const pool = { connect: async () => db } as unknown as Pool;
  const request = vi
    .fn()
    .mockImplementation(async () => new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", request);
  const first = new PairDelivery(pool, config);
  for (let i = 0; i < 5; i++) await first.dispatch();
  expect((await first.dispatch()).blocked).toBe(true);
  expect(outcomes).toHaveLength(5);
  expect(
    outcomes.every(
      (x) => x.state === "pending" && x.delay >= 125 && x.delay <= 250,
    ),
  ).toBe(true);
  const second = new PairDelivery(pool, {
    ...config,
    endpoint: "https://example.invalid/other",
  });
  row.version = 5;
  await second.dispatch();
  expect(outcomes.at(-1)?.state).toBe("failed");
  request.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect(await second.dispatch()).toMatchObject({ claimed: 1, sent: 0 });
  expect(request).toHaveBeenCalledWith(
    "https://example.invalid/other",
    expect.objectContaining({ redirect: "error" }),
  );
});
