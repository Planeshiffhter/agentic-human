import { sha256Hex } from "../crypto";
import type { Batch3Record } from "./repository";

type Sink = "metrics" | "traces";
export function otlp(row: Batch3Record, sink: Sink) {
  const resource = {
    attributes: [
      {
        key: "service.name",
        value: { stringValue: String(row.payload.serviceName) },
      },
      { key: "r11.workspace", value: { stringValue: row.tenantId } },
    ],
  };
  const scope = { name: "multica.r11.telemetry", version: "1.0.0" };
  const source = String(row.payload.traceId).replaceAll("-", "").toLowerCase();
  const traceId =
    /^[0-9a-f]{32}$/.test(source) && !/^0+$/.test(source)
      ? source
      : sha256Hex(row.tenantId + "/" + source).slice(0, 32);
  const spanId = sha256Hex(row.tenantId + "/" + row.id).slice(0, 16);
  const time = BigInt(Date.parse(row.createdAt)) * 1000000n;
  const duration = BigInt(Math.round(Number(row.payload.latencyMs) * 1000000));
  const startTimeUnixNano = String(time - duration),
    timeUnixNano = String(time);
  const attributes = [
    { key: "r11.usage_id", value: { stringValue: row.id } },
    {
      key: "r11.sample_reason",
      value: { stringValue: String(row.payload.sampleReason) },
    },
    {
      key: "r11.cost_usd",
      value: { doubleValue: Number(row.payload.costUsd) },
    },
  ];
  if (sink === "metrics") {
    const point = {
      attributes,
      startTimeUnixNano,
      timeUnixNano,
      asInt: "1",
      ...(row.payload.sampled
        ? { exemplars: [{ traceId, spanId, timeUnixNano, asInt: "1" }] }
        : {}),
    };
    return {
      resourceMetrics: [
        {
          resource,
          scopeMetrics: [
            {
              scope,
              metrics: [
                {
                  name: "r11.usage",
                  unit: "{operation}",
                  sum: {
                    dataPoints: [point],
                    aggregationTemporality: 1,
                    isMonotonic: true,
                  },
                },
              ],
            },
          ],
        },
      ],
    };
  }
  const span = {
    traceId,
    spanId,
    name: "R11-F11",
    kind: 1,
    startTimeUnixNano,
    endTimeUnixNano: timeUnixNano,
    attributes,
    status: { code: row.payload.isError ? 2 : 1 },
  };
  return {
    resourceSpans: [{ resource, scopeSpans: [{ scope, spans: [span] }] }],
  };
}

export type ExportSettings = {
  origin: string;
  token: string;
  fetcher?: typeof fetch;
};
function settings(): ExportSettings {
  return {
    origin: process.env.R11_R07_ORIGIN ?? "",
    token: process.env.R11_R07_TOKEN ?? "",
  };
}

export async function exportReceipt(
  row: Batch3Record,
  sink: Sink,
  signal: AbortSignal,
  config = settings(),
) {
  const { origin, token, fetcher = fetch } = config;
  const url = new URL(origin);
  if (
    origin !== url.origin ||
    !/^[-a-zA-Z0-9._~+/=]{1,4096}$/.test(token) ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
  )
    return false;
  const res = await fetcher(origin + "/v1/" + sink, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
      "idempotency-key": "R11-F11/" + row.id + "/" + sink,
    },
    body: JSON.stringify(otlp(row, sink)),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    return false;
  }
  const reader = res.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) return false;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const ack: unknown = JSON.parse(text + decoder.decode());
  // A partial acceptance must never be reported as a completed export.
  if (!ack || typeof ack !== "object" || Array.isArray(ack)) return false;
  if (!Object.keys(ack).length) return true;
  if (!("partialSuccess" in ack) || Object.keys(ack).length !== 1) return false;
  const p = ack.partialSuccess;
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  return Object.entries(p).every(([field, value]) =>
    field === "errorMessage"
      ? typeof value === "string"
      : field ===
          (sink === "traces" ? "rejectedSpans" : "rejectedDataPoints") &&
        (value === "0" || value === 0),
  );
}
