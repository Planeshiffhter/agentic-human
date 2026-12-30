"use client";
import { useRef, useEffect, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";

type Item = {
  tenantId: string;
  id: string;
  version: number;
  status: string;
  payload: {
    selectedModelId: string;
    responseText: string;
    dlpFindingsCount: number;
    outputBlocked: boolean;
    fallbackUsed: boolean;
    usage: { total_tokens: number };
  };
};
export function RouterPanel({ endpoint }: { endpoint: string }) {
  const id = useWorkspaceId();
  return id ? (
    <PromptForm workspace={id} endpoint={endpoint} key={id} />
  ) : (
    <p role="status">Select a workspace.</p>
  );
}
function PromptForm({
  workspace,
  endpoint,
}: {
  workspace: string;
  endpoint: string;
}) {
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState("block");
  const [history, show] = useState<Item[] | null>(null);
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const key = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function cancel() {
    active.current?.abort();
    pending(false);
    show(null);
    fail("");
  }
  async function run(method: "GET" | "POST" | "PATCH" | "DELETE", row?: Item) {
    if (busy || getCurrentWsId() !== workspace) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      getCurrentWsId() === workspace && !controller.signal.aborted;
    const headers = new Headers({ "content-type": "application/json" });
    let body: string | undefined;
    if (method === "POST") {
      headers.set("idempotency-key", (key.current ??= crypto.randomUUID()));
      body = JSON.stringify({
        schemaVersion: 1,
        promptText: draft,
        dlpMode: mode,
      });
    } else if (row)
      body = JSON.stringify({
        id: row.id,
        expectedVersion: row.version,
        ...(method === "PATCH" ? { status: "completed" } : {}),
      });
    pending(true);
    show(null);
    fail("");
    try {
      const response = await workspaceRequest(endpoint, {
        method,
        headers,
        body,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]),
        cache: "no-store",
        redirect: "error",
      });
      if (!valid()) return;
      if (response.status === 401 || response.status === 403) {
        fail("Workspace access denied.");
        return;
      }
      if (response.status === 409) {
        fail("The request or version changed. Refresh history.");
        return;
      }
      if (response.status === 400) {
        fail("Prompt blocked. Remove protected data or choose redaction.");
        return;
      }
      if (!response.ok) {
        fail("No confirmation from the router. Retry the same request.");
        return;
      }
      const result = await response.json();
      if (!valid()) return;
      const rows: Item[] =
        method === "GET"
          ? result.records
          : method === "DELETE"
            ? []
            : [result.record];
      if (
        result.tenantId !== workspace ||
        !Array.isArray(rows) ||
        rows.some((r) => r.tenantId !== workspace)
      )
        throw Error();
      if (method === "POST") {
        key.current = null;
        setDraft("");
      }
      show(rows);
    } catch {
      if (valid()) fail("No confirmation. Retry the same request.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Protected inference" className="space-y-4">
      <h2 className="font-medium">Protected inference</h2>
      <p>
        Only use approved information. The workspace router chooses an eligible
        model.
      </p>
      <label className="block">
        Prompt
        <textarea
          className="block w-full rounded-md border p-2"
          maxLength={8000}
          disabled={busy}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            key.current = null;
            fail("");
          }}
        />
      </label>
      <label>
        Protected fields{" "}
        <select
          className="rounded-md border p-1"
          value={mode}
          disabled={busy}
          onChange={(e) => {
            setMode(e.target.value);
            key.current = null;
            fail("");
          }}
        >
          <option value="block">Block request</option>
          <option value="redact">Redact before sending</option>
        </select>
      </label>
      <div className="flex gap-4">
        <button
          type="button"
          disabled={busy || !draft.trim()}
          onClick={() => void run("POST")}
        >
          Send prompt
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
      {history?.length === 0 && <p>No visible responses.</p>}
      {history?.map((row) => (
        <article key={row.id} className="space-y-2 border-t pt-3">
          <p>
            {row.payload.selectedModelId} · {row.payload.usage.total_tokens}{" "}
            tokens · {row.payload.dlpFindingsCount} protected fields{" "}
            {row.payload.fallbackUsed ? "· Backup model" : ""}
          </p>
          <p className="whitespace-pre-wrap">
            {row.payload.outputBlocked
              ? "Response blocked by policy."
              : row.payload.responseText}
          </p>
          <div className="flex gap-3">
            {row.status === "routed" && (
              <button type="button" onClick={() => void run("PATCH", row)}>
                Mark reviewed
              </button>
            )}
            <button type="button" onClick={() => void run("DELETE", row)}>
              Delete response
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
