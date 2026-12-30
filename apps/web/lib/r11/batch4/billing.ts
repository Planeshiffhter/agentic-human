import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createNoStoreJsonResponse as json, enforceR11AuthGuard } from "../auth-guard";
import { canonicalChecksum, sha256Hex } from "../crypto";
import { BATCH4_FEATURES, buildBatch4CloudEvent, evaluateBillingEntitlement, F20CreateSchema } from "./domain";
import type { Batch4HandlerDeps } from "./route-factory";
import { billingAccount, projectEvent, sendMeter, verifyDelivery } from "./stripe";

const meta = BATCH4_FEATURES.f20;
const delivery = z.strictObject({ schemaVersion: z.literal(1), receiptId: z.uuid() });

async function bounded(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024 * 1024) return null;
      parts.push(value);
    }
    return Buffer.concat(parts);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function error(status: number, code: string) {
  return json({ error: { code, retryable: status === 503, correlation_id: randomUUID(),
    degraded_fallback_used: false } }, status);
}

export function billingHandlers(getDeps: () => Promise<Batch4HandlerDeps>) {
  function route(method: "GET" | "POST" | "PATCH" | "DELETE") {
    return async (request: Request) => {
      const { repo, signingSecret, authLookup, resilience } = await getDeps();
      const start = performance.now();
      const auth = await enforceR11AuthGuard(request, {
        lookup: authLookup, signingSecret, requiredRole: "admin",
        targetTenantId: new URL(request.url).searchParams.get("tenantId") ?? undefined,
      });
      if (!auth.ok) return auth.response;
      const { tenantId, actorId } = auth.principal;
      if (resilience?.isDegraded(tenantId)) return error(503, "CIRCUIT_OPEN");
      if (resilience && !resilience.consumeRateLimit(tenantId)) return error(429, "RATE_LIMITED");
      if (method === "DELETE") return error(409, "IMMUTABLE_RECEIPT");

      const account = billingAccount(tenantId);
      const scope = account ? sha256Hex(account.subscription) : "";
      if (method === "GET") {
        const overview = account ? await repo.billingOverview(tenantId, scope) : { status: "unconfigured", invoices: [] };
        return json({ tenantId, featureId: meta.featureId, contract: meta.contract, ...overview }, 200);
      }
      const body = await bounded(request);
      if (!body) return error(400, "INVALID_BODY");
      const signature = request.headers.get("stripe-signature");
      let input: unknown;
      if (signature === null) {
        try { input = JSON.parse(body.toString("utf8")); }
        catch { return error(400, "INVALID_BODY"); }
      }
      // A browser estimate cannot create an entitlement or charge.
      if (method === "POST" && signature === null) {
        const quote = F20CreateSchema.safeParse(input);
        if (!quote.success) return error(400, "INVALID_ESTIMATE");
        const { planTier, usageUnits } = quote.data;
        return json({ tenantId, estimateOnly: true, estimate: evaluateBillingEntitlement(planTier, usageUnits) }, 200);
      }
      if (!account) return error(503, "ACCOUNT_NOT_CONFIGURED");
      const save = async (key: string, payload: Record<string, unknown>) => {
        const { record, replayed } = await repo.create("f20", {
          tenantId, idempotencyKey: key, status: "recorded", payload,
        });
        if (canonicalChecksum(record.payload) !== canonicalChecksum(payload)) return error(409, "KEY_CONFLICT");
        if (!replayed) await repo.appendUsageLedger({
          tenantId, actorId, featureId: meta.featureId, operation: method,
          unitsConsumed: 0, latencyMs: performance.now() - start, recordId: record.id,
        });
        return json({ tenantId, replayed, id: record.id,
          cloudEvent: buildBatch4CloudEvent("f20", tenantId, record.id, { kind: payload.kind }) }, replayed ? 200 : 201);
      };

      if (method === "POST") {
        const keys = [process.env.R11_STRIPE_WEBHOOK_KEY, process.env.R11_STRIPE_PREVIOUS_KEY].filter((k): k is string => !!k);
        if (!keys.length) return error(503, "WEBHOOK_NOT_CONFIGURED");
        if (!verifyDelivery(body, signature ?? "", keys, Math.floor(Date.now() / 1000))) return error(401, "BAD_SIGNATURE");
        let event;
        try { event = projectEvent(body, account); }
        catch { return error(400, "INVALID_EVENT"); }
        await repo.lockBilling(tenantId);
        return save("stripe:" + event.eventId, { ...event, digest: sha256Hex(body) });
      }

      const parsed = delivery.safeParse(input);
      if (!parsed.success) return error(400, "INVALID_RECEIPT");
      await repo.lockBilling(tenantId);
      const key = "meter:" + parsed.data.receiptId.toLowerCase();
      const prior = await repo.findByIdempotencyKey("f20", tenantId, key);
      if (prior) {
        if (prior.payload.account !== scope || prior.payload.kind !== "meter") return error(409, "KEY_CONFLICT");
        return json({ tenantId, replayed: true, id: prior.id }, 200);
      }
      const receipt = await repo.meteredReceipt(tenantId, parsed.data.receiptId);
      if (!receipt) return error(404, "RECEIPT_UNAVAILABLE");
      const { status } = await repo.billingOverview(tenantId, scope);
      if (status !== "active") return error(409, "INACTIVE_SUBSCRIPTION");
      const accepted = await sendMeter(account, receipt, request.signal).catch(() => false);
      if (!accepted) return error(503, "OWN14_PROVIDER_UNAVAILABLE");
      return save(key, { kind: "meter", account: scope, ...receipt });
    };
  }
  return { GET: route("GET"), POST: route("POST"), PATCH: route("PATCH"), DELETE: route("DELETE") };
}
