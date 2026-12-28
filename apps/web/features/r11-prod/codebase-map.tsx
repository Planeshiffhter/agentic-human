"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { parseWithFallback } from "@multica/core/api/schema";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { useEffect, useRef, type FormEvent } from "react";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const info = z.object({
  repoSlug: z.string(), commitSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  nodeCount: z.number().int(), edgeCount: z.number().int(),
});
const record = z.object({ version: z.number().int(), payloadJson: info });
const list = z.object({ records: z.array(record) });
const node = z.object({ id: z.string(), name: z.string(), path: z.string(), line: z.number().int() });
const hop = z.object({
  matches: z.array(node), neighbors: z.array(node), hopLatencyMs: z.number(),
  edges: z.array(z.object({ fromSymbol: z.string(), toSymbol: z.string(), relation: z.string() })),
  repoSlug: z.string(), commitSha: z.string(), version: z.number(),
});
type Lookup = { graph: z.infer<typeof record>; symbol: string };
const control = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";

export function CodebaseMap({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return <Panel key={workspace} workspace={workspace} endpoint={endpoint} />;
}

function Panel({ endpoint, workspace }: { workspace: string; endpoint: string }) {
  const uploadKey = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function request<T>(schema: z.ZodType<T>, signal: AbortSignal, suffix = "", init?: RequestInit) {
    if (getCurrentWsId() !== workspace) throw new Error("Workspace changed.");
    const res = await workspaceRequest(endpoint + suffix, {
      ...init, cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (res.status === 401 || res.status === 403) throw new Error("Authentication required. Check your workspace permissions.");
    if (res.status === 404) throw new Error("Symbol or revision missing. Refresh the map.");
    if (res.status === 409) throw new Error("Index conflict. Refresh and generate a new snapshot.");
    if (!res.ok) throw new Error("Map unavailable. Verify the file and retry.");
    const result = parseWithFallback<T | null>(await res.json(), schema, null, { endpoint });
    if (!result) throw new Error("Unexpected map response.");
    return result;
  }
  const index = useQuery({
    queryKey: ["r11", workspace, endpoint], retry: false, gcTime: 0,
    queryFn: ({ signal }) => request(list, signal),
  });
  const action = useMutation({
    retry: false, gcTime: 0,
    mutationFn: async (arg: Lookup | File) => {
      const controller = new AbortController();
      active.current = controller;
      try {
        if (arg instanceof File) {
          if (!arg.size || arg.size > 1048576) throw new Error("Choose a non-empty JSON file up to 1 MiB.");
          uploadKey.current ??= crypto.randomUUID();
          await request(z.object({ record }), controller.signal, "", {
            method: "POST", body: arg,
            headers: { "content-type": "application/json", "idempotency-key": uploadKey.current },
          });
          uploadKey.current = null;
          await index.refetch();
          return null;
        }
        const { repoSlug, commitSha } = arg.graph.payloadJson;
        const result = await request(hop, controller.signal, "?" + new URLSearchParams({ repoSlug, commitSha, symbol: arg.symbol }));
        if (result.version !== arg.graph.version || result.repoSlug !== repoSlug || result.commitSha !== commitSha) {
          throw new Error("Stale response. Refresh the map.");
        }
        return result;
      } finally {
        active.current = null;
      }
    },
  });
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("snapshot");
    if (file instanceof File) action.mutate(file);
  }
  const error = index.error ?? action.error;
  const pending = index.isFetching || action.isPending;
  const result = action.data;
  const current = result && index.data?.records.some(g => g.version === result.version &&
    g.payloadJson.repoSlug === result.repoSlug && g.payloadJson.commitSha === result.commitSha);
  return (
    <section aria-label="Codebase map" className="grid gap-4" aria-busy={pending}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Codebase map</h2>
        <span data-testid="batch13-health-badge">{error ? "Degraded" : pending ? "Checking" : "Healthy"}</span>
        <button className={control} disabled={pending} onClick={() => { action.reset(); void index.refetch(); }}>Refresh map</button>
      </div>
      <p className="text-sm">Create a committed snapshot with scripts/r11-git-symbols.mjs. Use version zero for the first upload.</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={upload}>
        <label className="grid gap-1">Snapshot JSON<input type="file" name="snapshot" accept=".json" required disabled={pending}
          onChange={() => { uploadKey.current = null; action.reset(); }} className={control} /></label>
        <button disabled={pending || !!index.error} className={control}>Publish snapshot</button>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">
        {error.name === "AbortError" ? "Canceled. Refresh the index before retrying." : error.message}{" "}
        <button className={control} disabled={pending} onClick={() => {
          if (action.error && action.variables && !index.error) action.mutate(action.variables);
          else { action.reset(); void index.refetch(); }
        }}>Retry</button>
      </p>}
      {pending && <p role="status">Checking map… {action.isPending &&
        <button className={control} onClick={() => active.current?.abort()}>Cancel</button>}</p>}
      {!index.error && !pending && index.data?.records.length === 0 && <p>No repositories indexed.</p>}
      {!index.error && !index.isFetching && !(action.error?.message.startsWith("Authentication")) &&
        index.data?.records.map(graph => (
          <article key={graph.payloadJson.repoSlug} className="grid gap-2 rounded-md border p-4 text-sm">
            <h3>{graph.payloadJson.repoSlug} · version {graph.version}</h3>
            <code className="break-all">{graph.payloadJson.commitSha}</code>
            <p>{graph.payloadJson.nodeCount} symbols · {graph.payloadJson.edgeCount} relationships</p>
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
              event.preventDefault();
              action.mutate({ graph, symbol: String(new FormData(event.currentTarget).get("symbol")).trim() });
            }}>
              <label className="grid gap-1">Symbol name or ID<input name="symbol" className={control} required maxLength={320} /></label>
              <button className={control} disabled={pending}>Find relationships</button>
            </form>
          </article>
        ))}
      {!error && !pending && current && result && <div className="grid gap-2 text-sm">
        <h3>{result.matches.length} matches · {result.hopLatencyMs.toFixed(2)} ms</h3>
        {[...result.matches, ...result.neighbors].map(n => <p key={n.id}>{n.name} · {n.path} line {n.line} · {n.id}</p>)}
        {result.edges.map((edge, i) => <code key={i} className="break-all">{edge.fromSymbol} {edge.relation} {edge.toSymbol}</code>)}
      </div>}
    </section>
  );
}
