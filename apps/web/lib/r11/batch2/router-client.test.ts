import { describe, it, expect, vi } from "vitest";
import { boundedJson, invokeR38 } from "./router-client";
import { F10CreateSchema, scanAndRedactDlp } from "./domain";

const input = {
  actorId: "reader",
  tenantId: "tenant",
  key: "local",
  secret: "secret".repeat(8),
  mode: "redact" as const,
  weights: { cost: 0.3, latency: 0.3, quality: 0.4 },
  signal: new AbortController().signal,
  text: "Send to hello@example.test",
};
const primary = {
  modelId: "a",
  expectedLatencyMs: 10,
  costPer1kTokensUsd: 0.1,
  qualityScore: 0.95,
};
const backup = {
  modelId: "b",
  expectedLatencyMs: 25,
  costPer1kTokensUsd: 0.2,
  qualityScore: 0.8,
};
const config = {
  origin: "https://router.example.test",
  token: "fixture",
  models: [primary, backup],
};
const raw = "sk-proj-abcdefghij_abcde123456789";
function stream(value: unknown) {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  return new Response(
    new ReadableStream({
      start(c) {
        for (const b of encoded) c.enqueue(Uint8Array.of(b));
        c.close();
      },
    }),
  );
}
const usage = { prompt_tokens: 4, completion_tokens: 10, total_tokens: 14 };
function completion(model = "a", content = raw) {
  return {
    model,
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage,
  };
}
describe("R38 protocol", () => {
  it("rejects unknown and empty routing preferences and protects nonstandard card groupings", () => {
    const base = { schemaVersion: 1, promptText: "hi" };
    for (const weights of [
      { ...input.weights, model: "other" },
      { cost: 0, quality: 0, latency: 0 },
    ]) {
      expect(F10CreateSchema.safeParse({ ...base, weights }).success).toBe(
        false,
      );
    }
    expect(
      scanAndRedactDlp("sk-123456789012345- and 3782 822463 10005")
        .redactedText,
    ).toBe("[REDACTED:API_KEY] and [REDACTED:CREDIT_CARD]");
  });
  it("redacts protected values across UTF-8 and network chunk boundaries before every attempt and response", async () => {
    const request = (await boundedJson(
      stream({ text: "π " + raw + " hello@example.test" }),
      1000,
    )) as { text: string };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(stream(completion("b")));
    const receipt = await invokeR38(
      { ...input, ...request },
      { ...config, fetcher },
    );
    expect(receipt).toMatchObject({
      selectedModelId: "b",
      responseText: "[REDACTED:API_KEY]",
      dlpFindingsCount: 3,
      fallbackUsed: true,
      usage,
    });
    expect(JSON.stringify(receipt)).not.toContain(raw);
    const keys = fetcher.mock.calls.map(([url, options]) => {
      expect(url).toBe(config.origin + "/v1/chat/completions");
      expect(String(options?.body)).not.toContain(raw);
      expect(String(options?.body)).not.toContain("hello@example.test");
      expect(String(options?.body)).toContain("π");
      return new Headers(options?.headers).get("idempotency-key");
    });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toEqual(keys[1]);
  });
  it("stops on an ambiguous timeout, partial or invalid response or upstream denial", async () => {
    for (const res of [
      new Response("", { status: 401 }),
      new Response("failed", { status: 503 }),
      new Response("{"),
      stream(completion("other")),
      stream({ ...completion(), usage: { ...usage, total_tokens: 1 } }),
    ]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(res);
      await expect(invokeR38(input, { ...config, fetcher })).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException("lost", "TimeoutError"));
    await expect(invokeR38(input, { ...config, fetcher })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects large responses, untrusted origins and a conflicting model catalog", async () => {
    await expect(boundedJson(stream({ data: raw }), 5)).rejects.toThrow();
    for (const origin of [
      "http://router.test",
      "https://router.test/path",
      "https://foo@host",
    ])
      await expect(invokeR38(input, { ...config, origin })).rejects.toThrow();
    await expect(
      invokeR38(input, { ...config, models: [primary, primary] }),
    ).rejects.toThrow();
    expect(
      scanAndRedactDlp("Bearer abcdefghijklmnopqrstuvwxyz==").redactedText,
    ).toBe("[REDACTED:BEARER_TOKEN]");
  });
  it("blocks protected input and output, and never retries more than three times", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(stream(completion()));
    await expect(
      invokeR38({ ...input, mode: "block" }, { ...config, fetcher }),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    const result = await invokeR38(
      { ...input, mode: "block", text: "safe" },
      { ...config, fetcher },
    );
    expect(result.outputBlocked).toBe(true);
    expect(result.responseText).toBe("");
    const busy = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(null, {
          status: 503,
          headers: { "x-r38-accepted": "false" },
        }),
    );
    await expect(
      invokeR38(input, { ...config, fetcher: busy }),
    ).rejects.toThrow();
    expect(busy).toHaveBeenCalledTimes(4);
  });
});
