"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";

const history = z.object({
  featureId: z.literal("R11-F20"), tenantId: z.string(), status: z.string(),
  invoices: z.array(z.object({
    id: z.string(), status: z.string(), billed: z.number().int(), recorded: z.number().int(), matched: z.boolean(),
  })),
});
const quote = z.object({
  tenantId: z.string(), estimateOnly: z.literal(true),
  estimate: z.object({ overageUnits: z.number().int(), estimatedOverageUsd: z.number() }),
});

export function BillingPanel({ endpoint }: { endpoint: string }) {
  const tenant = useWorkspaceId();
  return <Account key={tenant} tenant={tenant} endpoint={endpoint} />;
}

function Account({ tenant, endpoint }: { tenant: string; endpoint: string }) {
  const active = useRef<AbortController | null>(null);
  const [account, show] = useState<z.infer<typeof history> | null>(null);
  const [estimate, preview] = useState<z.infer<typeof quote>["estimate"] | null>(null);
  const [busy, pending] = useState(false);
  const [error, fail] = useState("");
  const run = useCallback(async (body?: string) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const valid = () => !controller.signal.aborted && tenant === getCurrentWsId();
    preview(null);
    fail("");
    pending(true);
    try {
      if (!valid()) throw Error("Workspace changed");
      const response = await workspaceRequest(endpoint, {
        signal: controller.signal, method: body ? "POST" : "GET",
        headers: { "content-type": "application/json" }, body,
      });
      if (!response.ok) {
        if (response.status === 401) throw Error("Authentication required");
        if (response.status === 403) throw Error("Billing requires workspace administrator access.");
        throw Error("Billing unavailable. Refresh and try again.");
      }
      const data: unknown = await response.json();
      if (!valid()) return;
      if (body) {
        const result = quote.safeParse(data);
        if (!result.success || result.data.tenantId !== tenant) throw Error("Invalid estimate");
        preview(result.data.estimate);
      } else {
        const result = history.safeParse(data);
        if (!result.success || result.data.tenantId !== tenant) throw Error("Invalid billing account");
        show(result.data);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        show(null);
        fail(e instanceof Error ? e.message : "Request failed");
      }
    } finally {
      if (!controller.signal.aborted) pending(false);
    }
  }, [tenant, endpoint]);

  useEffect(() => {
    void run();
    return () => active.current?.abort();
  }, [run]);

  return (
    <section aria-label="Workspace billing" className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Subscription and invoice reconciliation</h1>
      <button type="button" disabled={busy} onClick={() => void run()}>Refresh billing</button>
      {busy && <button type="button" onClick={() => { active.current?.abort(); pending(false); }}>Cancel</button>}
      {error && <p role="alert">{error}</p>}
      {account && <>
        <p>Subscription {account.status}</p>
        {account.invoices.length === 0 ? <p>No invoices available.</p> : (
          <ul>{account.invoices.map(invoice => (
            <li key={invoice.id}>{invoice.id} · {invoice.status} · {invoice.billed} billed units · {invoice.recorded} recorded units · {invoice.matched ? "Matched" : "Review discrepancy"}</li>
          ))}</ul>
        )}
        <form className="flex flex-wrap gap-3" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void run(JSON.stringify({ planTier: data.get("plan"), billingPeriod: data.get("period"), usageUnits: Number(data.get("units")) }));
        }}>
          <label>Plan<select name="plan">{["free", "pro", "team", "enterprise"].map(plan => <option key={plan}>{plan}</option>)}</select></label>
          <label>Billing month<input type="month" name="period" required /></label>
          <label>Usage units<input type="number" min={0} max={10000000} name="units" required /></label>
          <button disabled={busy} type="submit">Estimate overage</button>
        </form>
        {estimate && <p role="status">Estimate only · {estimate.overageUnits} excess units · USD {estimate.estimatedOverageUsd.toFixed(2)}. No charge was made.</p>}
      </>}
    </section>
  );
}
