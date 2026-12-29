"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";
type Row = {
  tenantId: string;
  id: string;
  version: number;
  status: string;
  payload: {
    params: { documentId: string; maxWords: number };
    toolName: string;
    own: boolean;
    canReview: boolean;
    expiresAt: number;
  };
};
export function ToolPanel({ endpoint }: { endpoint: string }) {
  const id = useWorkspaceId();
  return id ? (
    <Workspace key={id} workspace={id} endpoint={endpoint} />
  ) : (
    <p role="status">Select a workspace.</p>
  );
}
function Workspace({
  endpoint,
  workspace,
}: {
  endpoint: string;
  workspace: string;
}) {
  const [name, change] = useState("");
  const [rows, show] = useState<Row[] | null>(null);
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const key = useRef<{ signature: string; id: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function cancel() {
    active.current?.abort();
    pending(false);
    fail("");
  }
  const [output, setOutput] = useState("");
  async function run(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    row?: Row,
    action?: string,
  ) {
    if (busy || getCurrentWsId() !== workspace) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      !controller.signal.aborted && getCurrentWsId() === workspace;
    const headers = new Headers({ "content-type": "application/json" });
    let body: string | undefined;
    if (method === "POST") {
      const signature = JSON.stringify({
        schemaVersion: 1,
        toolName: "document.summary",
        params: { documentId: name.trim(), maxWords: 100 },
      });
      if (key.current?.signature !== signature)
        key.current = { signature, id: crypto.randomUUID() };
      headers.set("idempotency-key", key.current.id);
      body = signature;
    } else if (row)
      body = JSON.stringify({
        schemaVersion: 1,
        id: row.id,
        expectedVersion: row.version,
        action,
      });
    pending(true);
    fail("");
    setOutput("");
    try {
      const response = await workspaceRequest(endpoint, {
        method,
        body,
        headers,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      if (!valid()) return;

      if (
        response.status === 403 ||
        response.status === 401 ||
        response.status === 404
      ) {
        show(null);
        fail("Access denied. Check permissions and refresh.");
        return;
      }
      if (response.status === 409) {
        show(null);
        fail("Record changed or expired. Refresh history.");
        return;
      }
      if (response.status === 400) {
        fail("Check the supplied value.");
        return;
      }
      if (!response.ok) {
        fail("Service unavailable. Retry the request.");
        return;
      }
      const data = await response.json();
      if (!valid()) return;
      const list: Row[] = method === "GET" ? data.records : [data.record];
      if (
        data.tenantId !== workspace ||
        !Array.isArray(list) ||
        list.some(
          (item) => item.tenantId !== workspace || (row && row.id !== item.id),
        )
      )
        throw Error();
      if (method === "POST") {
        key.current = null;
        change("");
      }
      show((current) =>
        method === "GET"
          ? list
          : [
              ...list,
              ...(current ?? []).filter((item) => item.id !== list[0]!.id),
            ].slice(0, 100),
      );
      if (typeof data.output === "string") setOutput(data.output);
    } catch {
      if (valid()) fail("No confirmation. Refresh history before retrying.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Tool approvals" className="space-y-3">
      <h2 className="font-medium">Tool approvals</h2>
      <p>
        Request a document summary of up to 100 words. A different administrator
        must approve it. The original requester can then run it within ten
        minutes.
      </p>
      <label>
        Document ID{" "}
        <input
          className="rounded-md border p-1"
          placeholder="Document UUID"
          disabled={busy}
          value={name}
          maxLength={1000}
          onChange={(e) => change(e.target.value)}
        />
      </label>

      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void run("POST")}
        >
          Request approval
        </button>
        <button type="button" disabled={busy} onClick={() => void run("GET")}>
          Refresh history
        </button>
        {busy && (
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      {busy && <p role="status">Request pending…</p>}
      {error && <p role="alert">{error}</p>}
      {output && <p role="status">{output}</p>}
      {rows?.length === 0 && <p>No visible tool requests.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="space-y-2 border-t pt-3">
          <p>
            {row.payload.toolName} · {row.status}
          </p>
          <code>{row.payload.params.documentId}</code>
          <p>
            Maximum {row.payload.params.maxWords} words · expires{" "}
            {new Date(row.payload.expiresAt).toISOString()}
          </p>
          {row.payload.canReview && (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("PATCH", row, "approve")}
              >
                Approve
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("PATCH", row, "deny")}
              >
                Deny
              </button>
            </div>
          )}
          {row.payload.own && row.status === "approved" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("PATCH", row, "execute")}
            >
              Run approved tool
            </button>
          )}
          {row.payload.own &&
            ["approved", "pending_approval"].includes(row.status) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("PATCH", row, "cancel")}
              >
                Withdraw
              </button>
            )}
        </article>
      ))}
    </section>
  );
}
