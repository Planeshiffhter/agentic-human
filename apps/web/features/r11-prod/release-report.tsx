"use client";

import { useEffect, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { parseWithFallback } from "@multica/core/api/schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const receipt = z.object({
  id: z.string(), tenantId: z.string(), status: z.string(), auditChecksum: z.string(),
  payload: z.object({ revision: z.string(), inputDigest: z.string() }).passthrough(),
});
const listing = z.object({ records: z.array(receipt) });
const button = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";
type Props = { endpoint: string; title: string; instructions: string; onHealth?: (state: "healthy" | "degraded") => void };

function problem(status: number) {
  if ([401, 403].includes(status)) return "Workspace access required.";
  if (status === 409) return "Revision or receipt conflict. Check the commit and refresh.";
  if (status === 400 || status === 413) return "Invalid report. Check the file and its size.";
  return "Report service unavailable.";
}

export function ReleaseReport(props: Props) {
  const workspace = useWorkspaceId();
  return <Report key={workspace + props.endpoint} {...props} workspace={workspace} />;
}

function Report({ workspace, endpoint, title, instructions, onHealth }: Props & { workspace: string }) {
  const [file, setFile] = useState<File>();
  const [revision, setRevision] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const task = useRef<AbortController | null>(null);
  const key = useRef("");
  useEffect(() => () => { task.current?.abort(); }, []);
  async function send(signal: AbortSignal, body?: string) {
    if (!workspace || workspace !== getCurrentWsId()) throw new Error(problem(403));
    const response = await workspaceRequest(endpoint, {
      signal, method: body ? "POST" : "GET", body,
      headers: body ? { "content-type": "application/json", "idempotency-key": key.current } : {},
    });
    if (!response.ok) throw new Error(problem(response.status));
    return response.json();
  }
  const queries = useQueryClient();
  const list = useQuery({
    queryKey: ["r11-reports", workspace, endpoint], retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const data = parseWithFallback<z.infer<typeof listing> | null>(await send(signal), listing, null, { endpoint });
      if (!data || data.records.some(r => r.tenantId !== workspace)) throw new Error(problem(503));
      return data.records;
    },
  });
  async function publish() {
    if (!file || pending) return;
    const controller = new AbortController();
    task.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    try {
      if (file.size > 2097152 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) throw new Error(problem(400));
      const body = await file.text();
      if (controller.signal.aborted) return;
      let target: unknown;
      try { target = JSON.parse(body)?.revision; } catch { throw new Error(problem(400)); }
      if (target !== revision) throw new Error(problem(409));
      if (!key.current) key.current = crypto.randomUUID();
      const result = parseWithFallback<{ record: z.infer<typeof receipt> } | null>(
        await send(controller.signal, body), z.object({ record: receipt }), null, { endpoint });
      if (controller.signal.aborted) return;
      if (!result || result.record.tenantId !== workspace || result.record.payload.revision !== revision) throw new Error(problem(503));
      setNotice("Recorded " + result.record.status);
      await list.refetch();
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : problem(503));
    } finally {
      if (task.current === controller) setPending(false);
    }
  }
  const failure = error || list.error?.message;
  useEffect(() => {
    if (!list.isFetching) onHealth?.(failure ? "degraded" : "healthy");
  }, [failure, list.isFetching, onHealth]);
  return <section aria-label={title} className="space-y-3 rounded-lg border p-4">
    <h2 className="font-semibold">{title}</h2>
    <p className="text-sm text-muted-foreground">{instructions}</p>
    <label className="block">Target commit
      <input className="block w-full rounded-md border p-2 font-mono" value={revision} disabled={pending}
        onChange={e => { setRevision(e.target.value.trim()); key.current = ""; setError(""); setNotice(""); }} />
    </label>
    <label className="block">Report JSON (2 MiB maximum)
      <input className="block" type="file" accept=".json,application/json" disabled={pending}
        onChange={e => { setFile(e.target.files?.[0]); key.current = ""; setError(""); setNotice(""); }} />
    </label>
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={!file || !revision || pending} onClick={publish}>Check report</button>
      <button className={button} disabled={pending || list.isFetching}
        onClick={() => { setError(""); setNotice(""); void list.refetch(); }}>Refresh history</button>
      {(pending || list.isFetching) && <button className={button} onClick={() => {
        task.current?.abort(); setPending(false); setNotice("Cancelled. Refresh to confirm any saved result.");
        void queries.cancelQueries({ queryKey: ["r11-reports", workspace, endpoint] });
      }}>Cancel</button>}
    </div>
    {failure && <div role="alert">{failure} <button className={button} onClick={() => {
      if (error) void publish(); else void list.refetch();
    }}>Retry</button></div>}
    {!failure && <p role="status">{pending ? "Checking report…" : list.isFetching ? "Refreshing…" : notice}</p>}
    {!failure && list.data?.length === 0 && <p>No reports yet.</p>}
    {!failure && list.data?.map(row => <article key={row.id} className="space-y-2 break-all border-t py-3">
      <strong>{row.status}</strong> <code>{row.payload.revision}</code>
      <details><summary>Evidence and checksum</summary>
        <pre className="whitespace-pre-wrap">{JSON.stringify(row, null, 2)}</pre>
      </details>
    </article>)}
  </section>;
}
