"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";

const history = z.object({
  featureId: z.literal("R11-F21"),
  tenantId: z.string(),
  degradedMode: z.boolean(),
  edge: z.object({
    cache: z.enum(["hit", "miss", "bypass", "fallback"]),
    metrics: z.object({ samples: z.number().int(), p95Ms: z.number().nullable() }),
  }),
  records: z.array(z.object({
    id: z.string(), tenantId: z.string(), status: z.string(), version: z.number().int(),
    payload: z.object({
      benchmarkName: z.string(), reductionPercent: z.number(), cacheHitRatio: z.number(),
    }),
  })),
});
type History = z.infer<typeof history>;
type Row = History["records"][number];

export function EdgePanel({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return <PerformanceHistory key={workspace} workspace={workspace} endpoint={endpoint} />;
}

function PerformanceHistory({ workspace, endpoint }: { workspace: string; endpoint: string }) {
  const active = useRef<AbortController | null>(null);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const [data, show] = useState<History | null>(null);
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const [ttfb, measure] = useState(0);
  const [saved, confirmSave] = useState("");
  const [sample, report] = useState({ hits: 0, total: 0 });

  const run = useCallback(async (method = "GET", body?: string) => {
    if (workspace !== getCurrentWsId()) {
      show(null);
      fail("Workspace changed. Reload to continue.");
      return;
    }
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const current = () => !signal.aborted && workspace === getCurrentWsId();
    pending(true);
    fail("");
    confirmSave("");
    try {
      if (method !== "GET" && body) {
        const headers = new Headers({ "content-type": "application/json" });
        if (method === "POST") {
          if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };
          headers.set("idempotency-key", retry.current.key);
        }
        const result = await workspaceRequest(endpoint, { method, headers, body, signal });
        if (!current()) return;
        if (!result.ok) throw new Error(message(result.status));
        if (method === "POST") retry.current = null;
        confirmSave("Change saved.");
      }
      if (!current()) return;
      const start = performance.now();
      const response = await workspaceRequest(endpoint, { method: "GET", signal });
      const elapsed = performance.now() - start;
      if (!response.ok) throw new Error(message(response.status));
      const parsed = history.safeParse(await response.json());
      if (!current()) return;
      if (!parsed.success || parsed.data.tenantId !== workspace ||
          parsed.data.records.some(row => row.tenantId !== workspace)) {
        throw new Error("Unexpected workspace response. Refresh to retry.");
      }
      show(parsed.data);
      measure(Math.round(elapsed * 10) / 10);
      const cache = parsed.data.edge.cache;
      if (cache === "hit" || cache === "miss") {
        report(previous => ({ total: previous.total + 1, hits: previous.hits + Number(cache === "hit") }));
      }
    } catch (cause) {
      if (current()) {
        show(null);
        fail(cause instanceof Error ? cause.message : "Unable to load measurements.");
      }
    } finally {
      if (current()) pending(false);
    }
  }, [workspace, endpoint]);

  useEffect(() => {
    void run();
    return () => active.current?.abort();
  }, [run]);

  function change(row: Row, method: "PATCH" | "DELETE") {
    const status = row.status === "disabled" ? "active" : "disabled";
    void run(method, JSON.stringify({
      id: row.id, expectedVersion: row.version, ...(method === "PATCH" ? { status } : {}),
    }));
  }

  return (
    <section aria-label="Workspace edge performance" className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Edge performance</h1>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void run()}>Refresh</button>
        {busy && <button type="button" onClick={() => {
          active.current?.abort();
          pending(false);
          show(null);
          fail("Cancelled. Refresh to check for changes before retrying.");
        }}>Cancel</button>}
        {data && <>
          <span data-testid="health-badge">{data.degradedMode ? "Degraded Fallback Active" : "Healthy"}</span>
          <span>Summary cache {data.edge.cache}</span>
          <span>Time to headers {ttfb} ms</span>
          <span>Session hits {sample.hits}/{sample.total}</span>
          <span>Server P95 {data.edge.metrics.p95Ms ?? "—"} ms over {data.edge.metrics.samples} reads</span>
        </>}
      </div>
      {busy && <p role="status">Updating measurements…</p>}
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      <form className="flex flex-wrap gap-3" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void run("POST", JSON.stringify({
          benchmarkName: String(fields.get("name")).trim(),
          p95BaselineMs: Number(fields.get("base")), p95OptimizedMs: Number(fields.get("optimized")),
          cacheHits: sample.hits, cacheMisses: sample.total - sample.hits,
        }));
      }}>
        <label>Record name<input required maxLength={160} name="name" /></label>
        <label>Baseline P95 (ms)<input required type="number" name="base" min="1" max="60000" step="any" /></label>
        <label>Optimized P95 (ms)<input required type="number" name="optimized" min="0.1" max="60000" step="any" /></label>
        <button disabled={busy || !data} type="submit">Create R11-F21 measurement</button>
      </form>
      {data?.records.length === 0 && <p>No R11-F21 records found in this workspace.</p>}
      <ul>{data?.records.map(row => (
        <li key={row.id} className="flex flex-wrap gap-3 rounded-lg border p-3">
          <strong>{row.payload.benchmarkName}</strong>
          <span>{row.id}</span>
          <span>{row.status} · {row.payload.reductionPercent}% reduction · {row.payload.cacheHitRatio}% hits</span>
          <button disabled={busy} type="button" onClick={() => change(row, "PATCH")}>
            {row.status === "disabled" ? "Enable" : "Disable"}
          </button>
          <button disabled={busy} type="button" onClick={() => change(row, "DELETE")}>Delete</button>
        </li>
      ))}</ul>
    </section>
  );
}

function message(status: number) {
  if (status === 401 || status === 403) return "Access denied. Check workspace membership.";
  if (status === 409) return "The measurement changed. Refresh before retrying.";
  if (status === 429) return "Too many requests. Retry later.";
  return `Request failed (${status}). Refresh and retry.`;
}
