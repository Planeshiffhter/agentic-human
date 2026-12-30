import { z } from "zod";
import { hmacSha256Hex } from "../crypto";
import {
  ModelCandidateSchema,
  scanAndRedactDlp,
  selectParetoRoute,
} from "./domain";

const model = ModelCandidateSchema.extend({
  modelId: z.string().regex(/^[a-zA-Z0-9_./:-]{1,96}$/),
}).strict();
const catalog = z
  .array(model)
  .min(1)
  .max(12)
  .refine(
    (items) => new Set(items.map((x) => x.modelId)).size === items.length,
  );
const completion = z.object({
  model: z.string(),
  choices: z.tuple([
    z.object({
      message: z.object({ content: z.string().min(1).max(32000) }),
      finish_reason: z.literal("stop"),
    }),
  ]),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative().max(1000000),
    completion_tokens: z.number().int().nonnegative().max(1000000),
    total_tokens: z.number().int().positive().max(2000000),
  }),
});
type Config = {
  origin: string;
  token: string;
  models: unknown;
  fetcher?: typeof fetch;
};
export function routerConfig(): Config {
  const origin = process.env.R11_R38_ORIGIN ?? "";
  const token = process.env.R11_R38_TOKEN ?? "";
  const models: unknown = JSON.parse(process.env.R11_R38_MODELS ?? "null");
  return { origin, token, models };
}

export async function boundedJson(
  input: Request | Response,
  limit: number,
): Promise<unknown> {
  const reader = input.body?.getReader();
  if (!reader) throw Error("Missing body");
  let text = "";
  let bytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > limit) throw Error("Too large");
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

type Input = {
  tenantId: string;
  actorId: string;
  key: string;
  secret: string;
  text: string;
  signal: AbortSignal;
  weights: { cost: number; latency: number; quality: number };
  mode: "redact" | "block";
};
export async function invokeR38(input: Input, config: Config) {
  const { origin, token, fetcher = fetch } = config;
  const url = new URL(origin);
  if (
    origin !== url.origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
    !/^[!-~]{1,4096}$/.test(token)
  )
    throw Error("R38 configuration");
  const allowed = catalog.parse(config.models);
  const { selected, paretoFrontier } = selectParetoRoute(
    allowed,
    input.weights,
  );
  const backups = allowed.filter((x) => x !== selected);
  const secondary = backups.length
    ? selectParetoRoute(backups, input.weights).selected
    : undefined;
  const requestId = hmacSha256Hex(
    JSON.stringify([input.tenantId, input.actorId, input.key]),
    input.secret,
  );
  const deadline = AbortSignal.timeout(4800);
  const started = performance.now();
  const sanitized = scanAndRedactDlp(input.text);
  if (input.mode === "block" && sanitized.findings.length)
    throw Error("DLP policy");
  for (let attempt = 0; attempt < 4; attempt++) {
    const target = (attempt > 0 && secondary) || selected;
    if (attempt)
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.random() * 30 + 10 * 2 ** attempt),
      );
    if (deadline.aborted || input.signal.aborted) break;
    const res = await fetcher(origin + "/v1/chat/completions", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
        "idempotency-key": requestId,
        "x-workspace-id": input.tenantId,
      },
      signal: AbortSignal.any([
        input.signal,
        deadline,
        AbortSignal.timeout(1500),
      ]),
      body: JSON.stringify({
        model: target.modelId,
        stream: false,
        messages: [{ role: "user", content: sanitized.redactedText }],
      }),
    });
    // Only retry explicit pre-inference rejections. A lost or partial response
    // has unknown cost and must reuse the same R38 request identity.
    if (res.status !== 200) {
      const retry =
        res.status === 429 ||
        (res.status >= 500 && res.headers.get("x-r38-accepted") === "false");
      await res.body?.cancel();
      if (retry) continue;
      throw Error("R38 rejected request");
    }
    const result = completion.parse(await boundedJson(res, 131072));
    const { prompt_tokens, completion_tokens, total_tokens } = result.usage;
    if (
      result.model !== target.modelId ||
      prompt_tokens + completion_tokens !== total_tokens
    )
      throw Error("Invalid provider receipt");
    const output = scanAndRedactDlp(result.choices[0].message.content);
    const blocked = input.mode === "block" && output.findings.length > 0;
    return {
      redactedPrompt: sanitized.redactedText,
      responseText: blocked ? "" : output.redactedText,
      outputBlocked: blocked,
      dlpFindingsCount: sanitized.findings.length + output.findings.length,
      selectedModelId: target.modelId,
      selectedCostPer1kUsd: target.costPer1kTokensUsd,
      selectedExpectedLatencyMs: target.expectedLatencyMs,
      selectedQualityScore: target.qualityScore,
      paretoFrontier,
      utilityScore: selectParetoRoute(
        attempt && secondary ? backups : allowed,
        input.weights,
      ).utilityScore,
      usage: result.usage,
      attempts: attempt + 1,
      fallbackUsed: target.modelId !== selected.modelId,
      elapsedMs: Math.ceil(performance.now() - started),
    };
  }
  throw Error("R38 unavailable");
}
