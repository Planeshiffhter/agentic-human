"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { docTreeOptions } from "@multica/core/docs";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { getCurrentWsId } from "@multica/core/platform";
import { parseWithFallback } from "@multica/core/api/schema";
import { Button } from "@multica/ui/components/ui/button";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const stamp = z.object({
  tenantId: z.uuid(), id: z.uuid(), version: z.int().positive(),
  status: z.enum(["saved", "archived", "deleted"]),
  payload: z.object({ roomId: z.uuid(), revision: z.int().nonnegative(), stateSha256: z.string().regex(/^[a-f0-9]{64}$/) }),
});
const listing = z.object({ tenantId: z.uuid(), roomId: z.uuid(), records: z.array(stamp) });
const changed = z.object({ record: stamp });
type Stamp = z.infer<typeof stamp>;

export function Multiplayer({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return <Picker key={workspace} workspace={workspace} endpoint={endpoint} />;
}

function Picker({ workspace, endpoint }: { workspace: string; endpoint: string }) {
  const [selected, select] = useState("");
  const tree = useQuery({ ...docTreeOptions(workspace), enabled: !!workspace, retry: false });
  const docs = tree.data?.docs ?? [];
  const room = docs.find(doc => doc.id === selected);
  if (tree.isError) return <div role="alert">Unable to open documents. <Button onClick={() => void tree.refetch()}>Retry</Button></div>;
  if (tree.isPending) return <p role="status">Loading documents…</p>;
  if (!docs.length) return <p role="status">Create a document to start collaborating.</p>;
  return (
    <section className="space-y-3" aria-label="Shared document snapshots">
      <label>Shared document
        <select value={room?.id ?? ""} className="ml-2 rounded-md border p-2" onChange={e => select(e.target.value)}>
          <option value="">Select a document</option>
          {docs.map(doc => <option key={doc.id} value={doc.id}>{doc.title || "Untitled"}</option>)}
        </select>
      </label>
      {room && <Room key={room.id} roomId={room.id} workspace={workspace} endpoint={endpoint} />}
    </section>
  );
}

function Room({ workspace, roomId, endpoint }: { workspace: string; roomId: string; endpoint: string }) {
  const paths = useWorkspacePaths();
  const task = useRef<AbortController | null>(null);
  const key = useRef("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => { task.current?.abort(); }, []);
  function matches(item: Stamp) {
    return item.tenantId === workspace && item.payload.roomId === roomId;
  }
  async function send(signal: AbortSignal, method = "GET", item?: Stamp) {
    if (!workspace || workspace !== getCurrentWsId()) throw Error("Workspace changed.");
    const read = method === "GET";
    const response = await workspaceRequest(read ? endpoint + "?roomId=" + roomId : endpoint, {
      method, signal, cache: "no-store",
      headers: { "content-type": "application/json", ...(method === "POST" ? { "idempotency-key": key.current } : {}) },
      body: read ? undefined : JSON.stringify({
        schemaVersion: 1, roomId, id: item?.id, expectedVersion: item?.version,
        status: method === "PATCH" ? (item?.status === "saved" ? "archived" : "saved") : undefined,
      }),
    });
    if ([401, 403].includes(response.status)) throw Error("Document access denied.");
    if (response.status === 409) throw Error("Document or snapshot changed. Reconnect and retry.");
    if (!response.ok || getCurrentWsId() !== workspace) throw Error("Connection lost. Reconnect and retry.");
    return response.json();
  }
  const query = useQuery({
    queryKey: ["r11-multiplayer", workspace, roomId], retry: false, gcTime: 0, staleTime: 0,
    queryFn: async ({ signal }) => {
      const result = parseWithFallback<z.infer<typeof listing> | null>(await send(signal), listing, null, { endpoint });
      if (!result || result.tenantId !== workspace || result.roomId !== roomId || !result.records.every(matches))
        throw Error("Could not verify this document.");
      return result.records;
    },
  });
  async function update(method: "POST" | "PATCH" | "DELETE", item?: Stamp) {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setPending(true);
    setError("");
    if (method === "POST") key.current ||= crypto.randomUUID();
    try {
      const data = await send(controller.signal, method, item);
      const ack = parseWithFallback<z.infer<typeof changed> | null>(data, changed, null, { endpoint });
      if (!ack || !matches(ack.record)) throw Error("Could not verify the save.");
      if (method === "POST") key.current = "";
      if (!controller.signal.aborted) await query.refetch();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Retry the save.");
    } finally {
      task.current = null;
      setPending(false);
    }
  }
  const busy = pending || query.isFetching;
  const problem = error || query.error?.message;
  return (
    <div className="space-y-3">
      <p>Open the document to edit together and see live cursors. Snapshots only record saved changes.</p>
      <div className="flex flex-wrap items-center gap-2">
        <a className="underline" target="_blank" rel="noreferrer" href={paths.docDetail(roomId)}>Open shared editor</a>
        <Button disabled={busy || !!query.error} onClick={() => void update("POST")}>Save snapshot</Button>
        <Button variant="outline" disabled={busy} onClick={() => { setError(""); void query.refetch(); }}>Reconnect</Button>
        {pending && <Button variant="ghost" onClick={() => { task.current?.abort(); setError("Save unconfirmed. Reconnect before retrying."); }}>Cancel</Button>}
      </div>
      {busy ? <p role="status">Checking the server…</p> : problem ? <p role="alert">{problem}</p> :
        !query.data?.length ? <p role="status">No snapshots for this document.</p> :
        <ul className="space-y-2">{query.data.map(item => (
          <li className="flex flex-wrap items-center gap-2 rounded-md border p-3 motion-safe:animate-in motion-safe:fade-in" key={item.id}>
            <span>Revision {item.payload.revision} · {item.status} · {item.payload.stateSha256.slice(0, 12)}</span>
            <Button variant="outline" onClick={() => void update("PATCH", item)}>{item.status === "saved" ? "Archive" : "Restore"}</Button>
            {item.status === "archived" && <Button variant="outline" onClick={() => void update("DELETE", item)}>Remove snapshot</Button>}
          </li>
        ))}</ul>}
    </div>
  );
}
