"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { parseWithFallback } from "@multica/core/api/schema";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { Button } from "@multica/ui/components/ui/button";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const record = z.object({
  id: z.uuid(), tenantId: z.uuid(), version: z.int().positive(), expiresAt: z.int(),
  viewerScope: z.enum(["executive", "readonly", "team"]), status: z.enum(["minted", "expired", "deleted"]),
});
const session = z.object({ record, embedToken: z.string().min(1) });
const report = z.object({
  tenantId: z.uuid(), dashboardId: z.literal("workspace-usage"),
  metrics: z.array(z.object({ featureId: z.string(), units: z.string().regex(/^\d+$/) })),
});

export function UsageDashboard({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return <Dashboard workspace={workspace} key={workspace} endpoint={endpoint} />;
}

function Dashboard({ workspace, endpoint }: { workspace: string; endpoint: string }) {
  const [active, setActive] = useState<z.infer<typeof record> | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const credential = useRef("");
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{ scope: string; key: string } | null>(null);
  useEffect(() => () => { request.current?.abort(); credential.current = ""; }, []);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      credential.current = "";
      setActive(null);
      setError("Session expired. Open a new dashboard.");
    }, Math.max(0, active.expiresAt * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [active]);

  async function send(signal: AbortSignal, method: string, body?: object, download = false) {
    if (!workspace || getCurrentWsId() !== workspace) throw Error("Workspace changed.");
    const response = await workspaceRequest(endpoint + (download ? "?export=1" : ""), {
      signal, method, cache: "no-store", redirect: "error",
      headers: {
        "content-type": "application/json",
        ...(method === "GET" ? { "x-r37-session": credential.current } : {}),
        ...(method === "POST" && retry.current ? { "idempotency-key": retry.current.key } : {}),
      },
      body: body && JSON.stringify(body),
    });
    if (response.status === 401 || response.status === 403) throw Error("Dashboard access denied or expired.");
    if (response.status === 409) {
      retry.current = null;
      throw Error("Session changed. Try again.");
    }
    if (!response.ok || workspace !== getCurrentWsId()) throw Error("Dashboard unavailable. Try again.");
    return response.json();
  }
  async function read(signal: AbortSignal, download = false) {
    const value = parseWithFallback<z.infer<typeof report> | null>(await send(signal, "GET", undefined, download), report, null, { endpoint });
    if (!value || value.tenantId !== workspace || !credential.current) throw Error("Report could not be verified.");
    return value;
  }
  const query = useQuery({
    queryKey: ["r11-usage", workspace, active?.id], enabled: !!active, gcTime: 0, retry: false,
    queryFn: ({ signal }) => read(signal),
  });
  async function act(action: "readonly" | "executive" | "export" | "revoke") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      if (action === "export") {
        const value = await read(controller.signal, true);
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "workspace-usage.json";
        a.click();
        URL.revokeObjectURL(url);
      } else if (action === "revoke" && active) {
        await send(controller.signal, "PATCH", { id: active.id, expectedVersion: active.version, status: "expired" });
        credential.current = "";
        setActive(null);
      } else if (action === "readonly" || action === "executive") {
        if (retry.current?.scope !== action) retry.current = { scope: action, key: crypto.randomUUID() };
        const raw = await send(controller.signal, "POST", { dashboardId: "workspace-usage", viewerScope: action });
        const value = session.safeParse(raw);
        if (!value.success || value.data.record.tenantId !== workspace || value.data.record.viewerScope !== action ||
            value.data.record.expiresAt * 1000 <= Date.now()) throw Error("Session could not be verified.");
        if (controller.signal.aborted) return;
        credential.current = value.data.embedToken;
        retry.current = null;
        setActive(value.data.record);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Unable to open report.");
    } finally {
      request.current = null;
      setPending(false);
    }
  }
  return (
    <section className="space-y-3 rounded-md border p-4" aria-label="Workspace usage">
      <h2 className="font-medium">Batch 5 usage in the last 30 days</h2>
      <p>Recorded service units for this workspace. For invoice totals, use billing.</p>
      <div className="flex flex-wrap gap-2">
        {active ? <>
          <Button disabled={pending || query.isFetching} onClick={() => { setError(""); void query.refetch(); }}>Refresh</Button>
          {active.viewerScope === "executive" && <Button variant="outline" disabled={pending} onClick={() => void act("export")}>Export JSON</Button>}
          <Button variant="outline" disabled={pending} onClick={() => void act("revoke")}>Revoke session</Button>
        </> : <>
          <Button disabled={pending} onClick={() => void act("readonly")}>Open dashboard</Button>
          <Button variant="outline" disabled={pending} onClick={() => void act("executive")}>Open as administrator</Button>
        </>}
        {pending && <Button variant="ghost" onClick={() => request.current?.abort()}>Cancel</Button>}
      </div>
      {(pending || query.isFetching) ? <p role="status">Checking access…</p> :
        error || query.error ? <p role="alert">{error || query.error?.message}</p> :
        active && query.data && (query.data.metrics.length ?
          <table><thead><tr><th>Feature</th><th>Units</th></tr></thead><tbody>
            {query.data.metrics.map(m => <tr key={m.featureId}><td>{m.featureId}</td><td>{m.units}</td></tr>)}
          </tbody></table> : <p>No usage recorded.</p>)}
    </section>
  );
}
