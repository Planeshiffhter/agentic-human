"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { parseWithFallback } from "@multica/core/api/schema";
import { workspaceRequest } from "./workspace-request";

const example = {
  schemaVersion: 1, repoSlug: "org/project", prNumber: 1, revision: "",
  variables: [{ name: "balance", min: 0, max: 10 }, { name: "debit", min: 0, max: 10 }],
  assumptions: [{ name: "funds", left: ["debit"], relation: "<=", right: ["balance"] }],
  invariants: [{ name: "available", left: ["balance", "debit", "-"], relation: ">=", right: [0] }],
};
const titles = {
  proved: "Proved within bounds", counterexample: "Counterexample found",
  case_limit: "Inconclusive — case limit", timeout: "Inconclusive — time limit",
  empty_domain: "Inconclusive — no matching inputs",
};
const receipt = z.object({
  id: z.string().uuid(), version: z.number().int().positive(),
  payloadJson: z.object({
    contract: z.object({ repoSlug: z.string(), prNumber: z.number(), revision: z.string().min(40) }).passthrough(),
    solver: z.literal("bounded-integer-v1"), tenantId: z.string(),
    verdict: z.enum(["proved", "counterexample", "case_limit", "timeout", "empty_domain"]),
    proofArtifactSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
    counterexample: z.object({ invariant: z.string(), left: z.string(), relation: z.string(), right: z.string(),
      input: z.record(z.string(), z.number()) }).nullable(),
    cases: z.number(), qualifying: z.number(), checks: z.number(),
  }).refine(r => (r.verdict === "proved") === !!r.proofArtifactSha256 &&
    (r.verdict === "counterexample") === !!r.counterexample),
});
const listing = z.object({ records: z.array(receipt) });
const button = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";

function failure(status: number) {
  if (status === 401 || status === 403) return "Workspace access required.";
  if (status === 400 || status === 413) return "Check the contract, variable names and full revision hash.";
  if (status === 409) return "Receipt conflict. Refresh and check the original inputs.";
  return "Verification service unavailable.";
}

export function FiniteContract({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return <Panel key={workspace} endpoint={endpoint} workspace={workspace} />;
}

function Panel({ workspace, endpoint }: { workspace: string; endpoint: string }) {
  const [input, setInput] = useState(JSON.stringify(example, null, 2));
  const key = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function send(signal: AbortSignal, init: RequestInit = {}) {
    if (workspace !== getCurrentWsId()) throw new Error("Workspace changed. Reload the page.");
    const res = await workspaceRequest(endpoint, {
      ...init, cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (!res.ok) throw new Error(failure(res.status));
    return res.json() as Promise<unknown>;
  }
  const list = useQuery({
    queryKey: ["r11", workspace, endpoint], gcTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      const parsed = parseWithFallback<z.infer<typeof listing> | null>(await send(signal), listing, null, { endpoint });
      if (!parsed || parsed.records.some(r => r.payloadJson.tenantId !== workspace)) throw new Error(failure(503));
      return parsed.records;
    },
  });
  const run = useMutation({
    retry: false, gcTime: 0,
    mutationFn: async () => {
      const controller = new AbortController();
      active.current = controller;
      try {
        key.current ??= crypto.randomUUID();
        const json = await send(controller.signal, {
          method: "POST", body: input, headers: { "content-type": "application/json", "idempotency-key": key.current },
        });
        const result = parseWithFallback<{ record: z.infer<typeof receipt> } | null>(
          json, z.object({ record: receipt }), null, { endpoint });
        if (!result || result.record.payloadJson.tenantId !== workspace) throw new Error(failure(503));
        key.current = null;
        return result.record.id;
      } finally {
        active.current = null;
      }
    },
    onSuccess: async () => { await list.refetch(); },
  });
  const busy = run.isPending || list.isFetching;
  const error = run.error ?? list.error;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run.mutate();
  }
  return (
    <section aria-label="Finite verification" className="grid gap-4" aria-busy={busy}>
      <h2 className="font-semibold">Check a bounded integer contract</h2>
      <p className="text-sm">Enter the repository, PR and full commit hash. The result applies to the submitted model and ranges only.
        Expressions use postfix notation. For example, <code>{'["x", 1, "+"]'}</code> adds one to x.</p>
      <form className="grid gap-2" onSubmit={submit}>
        <label htmlFor="finite-contract">Contract JSON</label>
        <textarea id="finite-contract" rows={12} required disabled={busy} spellCheck={false}
          className="w-full rounded-md border p-3 font-mono text-xs" value={input}
          onChange={event => { key.current = null; run.reset(); setInput(event.target.value); }} />
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={busy || !!list.error}>Check invariants</button>
          <button type="button" className={button} disabled={busy}
            onClick={() => { run.reset(); void list.refetch(); }}>Refresh results</button>
          {run.isPending && <button type="button" className={button} onClick={() => active.current?.abort()}>Cancel</button>}
        </div>
      </form>
      {busy && <p role="status">Checking contract history…</p>}
      {error && <p role="alert" className="text-sm text-destructive">
        {error.name === "AbortError" ? "Canceled. Refresh before resubmitting." : error.message}{" "}
        <button className={button} disabled={busy} onClick={() => {
          if (run.error && !list.error) run.mutate();
          else { run.reset(); void list.refetch(); }
        }}>Retry</button></p>}
      {!busy && !error && !list.data?.length && <p>No verification results yet.</p>}
      {!error && !list.isFetching && list.data?.map(({ id, payloadJson: r }) => (
        <article key={id} className="grid gap-2 rounded-md border p-4 text-sm">
          <h3 className="font-semibold">{titles[r.verdict]}</h3>
          <p className="break-all">{r.contract.repoSlug} #{r.contract.prNumber} · {r.contract.revision}</p>
          <p>{r.cases} inputs · {r.qualifying} matched · {r.checks} checks</p>
          {r.counterexample && <p>Failed {r.counterexample.invariant} at {JSON.stringify(r.counterexample.input)}.
            Observed {r.counterexample.left} {r.counterexample.relation} {r.counterexample.right}.</p>}
          {r.proofArtifactSha256 && <code className="break-all">Proof SHA-256 {r.proofArtifactSha256}</code>}
          <a className="underline" download={id + ".json"}
            href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(r))}>Save receipt</a>
          <button className={button} disabled={busy} onClick={() => {
            run.reset(); key.current = null; setInput(JSON.stringify(r.contract, null, 2));
          }}>Load original contract</button>
        </article>
      ))}
    </section>
  );
}
