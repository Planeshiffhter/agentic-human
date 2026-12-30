import { createHmac } from "node:crypto";
import { z } from "zod";
import { constantTimeEqualHex, sha256Hex } from "../crypto";

const binding = z.strictObject({
  customer: z.string().regex(/^cus_[A-Za-z0-9]+$/),
  subscription: z.string().regex(/^sub_[A-Za-z0-9]+$/),
  price: z.string().regex(/^price_[A-Za-z0-9]+$/),
  meter: z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/),
  live: z.boolean(),
});
export type Account = z.infer<typeof binding>;

export function billingAccount(tenant: string): Account | undefined {
  const raw = process.env.R11_BILLING_ACCOUNTS;
  if (!raw) return;
  const accounts = z.record(z.uuid(), binding).parse(JSON.parse(raw));
  const account = accounts[tenant];
  if (!account) return;
  if (Object.values(accounts).filter(a => a.customer === account.customer || a.subscription === account.subscription).length !== 1) {
    throw Error("Ambiguous account mapping");
  }
  return account;
}

const base = z.object({
  id: z.string().regex(/^evt_[A-Za-z0-9]+$/),
  created: z.number().int().positive(),
  livemode: z.boolean(),
  type: z.string(),
  data: z.object({ object: z.unknown() }),
});
const subscription = z.object({
  id: z.string(), customer: z.string(), status: z.string().max(50),
  items: z.object({ data: z.array(z.object({ price: z.object({ id: z.string() }) })), has_more: z.literal(false) }),
});
const invoice = z.object({
  id: z.string().regex(/^in_[A-Za-z0-9]+$/), customer: z.string(), status: z.string().max(50),
  parent: z.object({ subscription_details: z.object({ subscription: z.string() }) }),
  lines: z.object({
    has_more: z.literal(false),
    data: z.array(z.object({
      pricing: z.object({ price_details: z.object({ price: z.string() }) }).nullish(),
      quantity: z.number().int().nonnegative().nullable(),
      period: z.object({ start: z.number().int().positive(), end: z.number().int().positive() }),
    })),
  }),
});

// Verify bytes before decoding. A rotating endpoint can have two v1 signatures.
export function verifyDelivery(body: Uint8Array, header: string, keys: string[], now: number) {
  const fields = header.split(",").map(x => x.trim());
  const timestamps = fields.filter(f => f.startsWith("t="));
  const time = timestamps[0]?.slice(2);
  if (timestamps.length !== 1 || !time || !/^\d{1,12}$/.test(time) || Math.abs(now - Number(time)) > 300) return false;
  return keys.some(key => {
    if (!key.startsWith("whsec_") || key.length < 24) return false;
    const sig = createHmac("sha256", key).update(time + ".").update(body).digest("hex");
    return fields.some(f => f.startsWith("v1=") && constantTimeEqualHex(f.slice(3), sig));
  });
}

export function projectEvent(body: Uint8Array, account: Account) {
  const event = base.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
  if (event.livemode !== account.live) throw Error("Wrong billing mode");
  const common = { eventId: event.id, created: event.created, account: sha256Hex(account.subscription) };
  if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
    const item = subscription.parse(event.data.object);
    if (item.customer !== account.customer || item.id !== account.subscription) throw Error("Wrong subscription");
    const eligible = item.items.data.some(line => line.price.id === account.price);
    const status = event.type.endsWith(".deleted") ? "canceled" : eligible ? item.status : "unmapped";
    return { ...common, kind: "subscription" as const, status };
  }
  if (!["invoice.finalized", "invoice.paid", "invoice.payment_failed", "invoice.voided"].includes(event.type)) {
    throw Error("Unsupported event");
  }
  const bill = invoice.parse(event.data.object);
  const lines = bill.lines.data.filter(line => line.pricing?.price_details.price === account.price);
  const line = lines[0];
  if (bill.customer !== account.customer || bill.parent.subscription_details.subscription !== account.subscription ||
      lines.length !== 1 || !line || line.quantity === null || line.period.start >= line.period.end) throw Error("Wrong invoice");
  return { ...common, kind: "invoice" as const, status: bill.status, invoiceId: bill.id,
    start: line.period.start, end: line.period.end, units: line.quantity };
}

export async function sendMeter(account: Account, receipt: { id: string; units: number; timestamp: number }, signal: AbortSignal) {
  const key = process.env.R11_STRIPE_METER_KEY;
  if (!key?.startsWith(account.live ? "rk_live_" : "rk_test_")) return false;
  const identifier = "r11-" + receipt.id;
  const response = await fetch("https://api.stripe.com/v1/billing/meter_events", {
    method: "POST", redirect: "error", cache: "no-store",
    headers: { authorization: "Bearer " + key, "idempotency-key": identifier },
    signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
    body: new URLSearchParams({
      identifier, event_name: account.meter, timestamp: String(receipt.timestamp),
      "payload[stripe_customer_id]": account.customer, "payload[value]": String(receipt.units),
    }),
  });
  if (!response.ok) return false;
  const reply = z.object({
    object: z.literal("billing.meter_event"), identifier: z.literal(identifier),
    event_name: z.literal(account.meter), livemode: z.literal(account.live),
    payload: z.object({ stripe_customer_id: z.literal(account.customer), value: z.literal(String(receipt.units)) }),
  });
  return reply.safeParse(await response.json()).success;
}
