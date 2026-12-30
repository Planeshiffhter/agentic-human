// @vitest-environment node
import { createHmac, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { billingAccount, projectEvent, sendMeter, verifyDelivery } from "./stripe";

const account = { customer: "cus_abc", subscription: "sub_abc", price: "price_a", meter: "usage", live: false };
const key = "whsec_" + randomUUID();
const raw = Buffer.from('{"data": "x"}\n');
const mac = createHmac("sha256", key).update("1000.").update(raw).digest("hex");
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("accepts a rotating v1 signature only for exact bytes within five minutes", () => {
  const header = "t=1000,v1=00,v1=" + mac;
  expect(verifyDelivery(raw, header, ["whsec_" + randomUUID(), key], 1001)).toBe(true);
  expect(verifyDelivery(raw.subarray(0, -1), header, [key], 1001)).toBe(false);
  for (const time of [699, 1301]) expect(verifyDelivery(raw, header, [key], time)).toBe(false);
  for (const invalid of ["t=1000," + header, "t=1000,v0=" + mac, "v1=" + mac, "t=invalid,v1=" + mac]) {
    expect(verifyDelivery(raw, invalid, [key], 1001)).toBe(false);
  }
});

it("rejects foreign subscriptions, test/live crossover, paginated snapshots and ambiguous mappings", () => {
  const tenant = randomUUID();
  vi.stubEnv("R11_BILLING_ACCOUNTS", JSON.stringify({ [tenant]: account, [randomUUID()]: account }));
  expect(() => billingAccount(tenant)).toThrow(/Ambiguous/);
  const encode = (object: object) => Buffer.from(JSON.stringify({ type: "customer.subscription.updated",
    id: "evt_abc", created: 101, livemode: false, data: { object } }));
  const item = { id: account.subscription, customer: account.customer, status: "active",
    items: { data: [{ price: { id: account.price } }], has_more: false } };
  expect(projectEvent(encode(item), account).status).toBe("active");
  expect(projectEvent(encode(item), { ...account, price: "price_new" }).status).toBe("unmapped");
  expect(() => projectEvent(encode(item), { ...account, live: true })).toThrow();
  expect(() => projectEvent(encode({ ...item, customer: "cus_x" }), account)).toThrow();
  expect(() => projectEvent(encode({ ...item, items: { ...item.items, has_more: true } }), account)).toThrow();
});

it("uses the same receipt as the provider identifier and retry key and validates the acknowledgement", async () => {
  const receipt = { id: randomUUID(), units: 3, timestamp: 123 };
  const signal = new AbortController().signal;
  vi.stubEnv("R11_STRIPE_METER_KEY", "rk_test_" + randomUUID());
  const provider = vi.fn().mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ object: "billing.meter_event", identifier: "r11-" + receipt.id,
      event_name: "usage", livemode: false, payload: { stripe_customer_id: "cus_abc", value: "3" } }));
  vi.stubGlobal("fetch", provider);
  expect(await sendMeter(account, receipt, signal)).toBe(false);
  expect(await sendMeter(account, receipt, signal)).toBe(true);
  for (const [url, init] of provider.mock.calls) {
    expect(url).toBe("https://api.stripe.com/v1/billing/meter_events");
    expect(init.headers["idempotency-key"]).toBe("r11-" + receipt.id);
    expect(init.body.get("identifier")).toBe("r11-" + receipt.id);
    expect(init.body.get("payload[value]")).toBe("3");
    expect(init.redirect).toBe("error");
  }
});
