import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { canonicalChecksum, sha256Hex } from "../crypto";
import { createNoStoreJsonResponse as json } from "../auth-guard";
import { buildBatch5CloudEvent, F25CreateSchema } from "./domain";
import { evaluateRollout } from "./rollout";
import type { PgBatch5Repository } from "./repository";

const lookup = z.strictObject({
  schemaVersion: z.literal(1),
  flagKey: F25CreateSchema.shape.flagKey,
  subjectKey: F25CreateSchema.shape.subjectKey.optional(),
});
const schema = z.strictObject({
  schemaVersion: z.literal(1),
  tenantId: z.uuid(),
  flagKey: F25CreateSchema.shape.flagKey,
  revision: z.int().positive(),
  expiresAt: z.int().positive(),
  disabled: z.boolean(),
  rolloutPercent: z.int().min(0).max(100),
  variants: F25CreateSchema.shape.variants.removeDefault(),
});
type Rule = z.infer<typeof schema>;
export interface RolloutSource {
  read(tenantId: string, flagKey: string, signal: AbortSignal): Promise<Rule>;
}

// The configured endpoint returns a signed JSON document. Verify the exact
// response bytes before decoding. Never forward a browser credential.
export const r16: RolloutSource = {
  async read(tenantId, flagKey, signal) {
    const origin = process.env.R11_R16_RULES_URL;
    const token = process.env.R11_R16_TOKEN;
    const pem = process.env.R11_R16_PUBLIC_KEY;
    if (!origin || !token || !pem) throw Error("Missing rollout configuration");
    const url = new URL(origin);
    const key = createPublicKey(pem);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      key.asymmetricKeyType !== "ed25519"
    )
      throw Error("Invalid rollout configuration");
    url.searchParams.set("flagKey", flagKey);
    const res = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
      headers: {
        authorization: "Bearer " + token,
        "x-tenant-id": tenantId,
        accept: "application/json",
      },
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw Error("Missing rule");
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        size += item.value.length;
        if (size > 16384) throw Error("Oversized rollout rule");
        chunks.push(item.value);
      }
    } finally {
      await reader.cancel();
    }
    const bytes = Buffer.concat(chunks);
    const signature = Buffer.from(
      res.headers.get("x-r16-signature") ?? "",
      "base64",
    );
    if (!verify(null, bytes, key, signature))
      throw Error("Invalid rollout signature");
    const rule = schema.parse(JSON.parse(bytes.toString("utf8")));
    if (
      rule.tenantId !== tenantId ||
      rule.flagKey !== flagKey ||
      rule.expiresAt <= Date.now()
    )
      throw Error("Invalid rollout scope or expiry");
    return rule;
  },
};

export async function assignSignedFlag(
  request: Request,
  raw: unknown,
  tenantId: string,
  actorId: string,
  repo: PgBatch5Repository,
) {
  const input = lookup.safeParse(raw);
  const retry = request.headers.get("idempotency-key")?.trim();
  if (!input.success || !retry)
    return json({ error: { code: "INVALID_FLAG_REQUEST" } }, 400);
  const { flagKey, subjectKey = actorId } = input.data;
  const started = performance.now();
  let rule: Rule;
  try {
    rule = await r16.read(tenantId, flagKey, request.signal);
  } catch {
    return json(
      {
        error: {
          code: "OWN14_PROVIDER_UNAVAILABLE",
          retryable: true,
          degraded_fallback_used: false,
        },
      },
      503,
      { "retry-after": "1" },
    );
  }
  const digest = canonicalChecksum(rule);
  const current = await repo.latestRollout(tenantId, flagKey);
  if (
    rule.expiresAt <= Date.now() ||
    (current &&
      (current.revision > rule.revision ||
        (current.revision === rule.revision && current.digest !== digest)))
  ) {
    return json({ error: { code: "STALE_ROLLOUT" } }, 409);
  }
  const idempotencyKey = "r16/" + sha256Hex(JSON.stringify([actorId, retry]));
  const inputChecksum = canonicalChecksum([flagKey, subjectKey, digest]);
  const assignment = evaluateRollout({ ...rule, subjectKey });
  const { record, replayed } = await repo.create("f25", {
    tenantId,
    idempotencyKey,
    status: assignment.enabled ? "assigned" : "disabled",
    payload: {
      flagKey,
      subjectKey,
      algorithm: "murmur3",
      ruleRevision: rule.revision,
      ruleDigest: digest,
      inputChecksum,
      ...assignment,
    },
  });
  if (record.payload.inputChecksum !== inputChecksum)
    return json({ error: { code: "KEY_CONFLICT" } }, 409);
  if (!replayed)
    await repo.appendUsageLedger({
      tenantId,
      actorId,
      featureId: "R11-F25",
      operation: "POST",
      unitsConsumed: 1,
      recordId: record.id,
      latencyMs: Math.round(performance.now() - started),
    });
  return json(
    {
      tenantId,
      featureId: "R11-F25",
      record,
      replayed,
      cloudEvent: buildBatch5CloudEvent("f25", tenantId, record.id, {
        revision: rule.revision,
        replayed,
      }),
    },
    replayed ? 200 : 201,
  );
}
