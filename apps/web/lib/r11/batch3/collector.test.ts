import { expect, it, vi } from "vitest";
import { otlp, exportReceipt } from "./collector";
import { evaluateAdaptiveTelemetrySample } from "./domain";

const row = {
  id: "record-1",
  tenantId: "alpha",
  status: "sampled",
  payload: {
    traceId: "trace-1",
    sampled: true,
    latencyMs: 25,
    serviceName: "workbench",
    isError: true,
    sampleReason: "tail_error",
    costUsd: 1.15,
  },
  createdAt: "2026-01-01T00:00:01.000Z",
  updatedAt: "2026-01-01T00:00:01.000Z",
  version: 1,
  idempotencyKey: "private",
  auditChecksum: "checksum",
};
const config = { origin: "https://receiver.example.test", token: "test-token" };
const signal = new AbortController().signal;
it("keeps all high-cost, slow and failed requests even when head sampling is disabled", () => {
  const value = {
    traceId: "trace-1",
    latencyMs: 1,
    sloLatencyThresholdMs: 200,
    isError: false,
    costUsd: 0,
    costAnomalyThresholdUsd: 2,
    headSampleRate: 0,
  };
  for (const change of [{ isError: true }, { latencyMs: 400 }, { costUsd: 10 }])
    expect(
      evaluateAdaptiveTelemetrySample({ ...value, ...change }).sampled,
    ).toBe(true);
  expect(evaluateAdaptiveTelemetrySample(value).sampled).toBe(false);
  expect(
    evaluateAdaptiveTelemetrySample({ ...value, headSampleRate: 1 }).sampled,
  ).toBe(true);
});
it("relates spans to exactly one delta usage measurement and excludes credentials", () => {
  const trace = otlp(row, "traces").resourceSpans![0]!.scopeSpans[0]!.spans[0]!;
  const point = otlp(row, "metrics").resourceMetrics![0]!.scopeMetrics[0]!
    .metrics[0]!.sum.dataPoints[0]!;
  expect(trace.traceId).toMatch(/^[a-f0-9]{32}$/);
  expect(trace.spanId).toMatch(/^[a-f0-9]{16}$/);
  expect(BigInt(trace.endTimeUnixNano) - BigInt(trace.startTimeUnixNano)).toBe(
    25000000n,
  );
  expect(point.exemplars![0]?.spanId).toBe(trace.spanId);
  expect(point.asInt).toBe("1");
  expect(JSON.stringify(point)).not.toContain("private");
  const dropped = otlp(
    { ...row, payload: { ...row.payload, sampled: false } },
    "metrics",
  );
  expect(JSON.stringify(dropped)).not.toContain("exemplars");
});
it("accepts collector acknowledgements only from the configured origin and rejects partial acceptance", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ partialSuccess: { rejectedSpans: "1" } }),
    )
    .mockResolvedValueOnce(
      Response.json({ partialSuccess: { rejectedSpans: "0" } }),
    )
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(Response.json({ partialSuccess: null }));
  for (const expected of [false, false, true, true, false, false, false])
    expect(
      await exportReceipt(row, "traces", signal, { ...config, fetcher }),
    ).toBe(expected);
  expect(fetcher.mock.calls[0]?.[0]).toBe(config.origin + "/v1/traces");
  expect(
    new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("idempotency-key"),
  ).toBe("R11-F11/record-1/traces");
  expect(
    await exportReceipt(row, "metrics", signal, {
      ...config,
      origin: "http://example.test",
      fetcher,
    }),
  ).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(7);
  fetcher.mockResolvedValueOnce(new Response(" ".repeat(8192) + "{}"));
  expect(
    await exportReceipt(row, "metrics", signal, { ...config, fetcher }),
  ).toBe(false);
});
