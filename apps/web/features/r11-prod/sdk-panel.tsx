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
    grantName: string;
    sdkLanguage: string;
    scopes: string[];
    keyPrefix: string;
    schemaChecksum: string;
    sdkChecksum: string;
  };
};
export function SdkPanel({ endpoint }: { endpoint: string }) {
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
  const [secret, setSecret] = useState("");
  const [language, select] = useState("typescript");
  const [scope, allow] = useState("issues:read");
  const [reveal, toggle] = useState(false);
  const [replay, replayed] = useState(false);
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
        grantName: name.trim(),
        contractVersion: "v1.0",
        sdkLanguage: language,
        scopes: [scope],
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
    setSecret("");
    toggle(false);
    replayed(false);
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
      if (method === "POST") {
        if (typeof data.sdkKey === "string") setSecret(data.sdkKey);
        else replayed(true);
      }
    } catch {
      if (valid()) fail("No confirmation. Refresh history before retrying.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="SDK grants" className="space-y-3">
      <h2 className="font-medium">SDK grants</h2>
      <p>
        Create a scoped v1.0 grant for this workspace. Keep the key with your
        session credentials in a secure store. If it is lost, revoke the grant
        and create another.
      </p>
      <label>
        Grant name{" "}
        <input
          className="rounded-md border p-1"
          placeholder="Release client"
          disabled={busy}
          value={name}
          maxLength={160}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <label>
        Language{" "}
        <select
          disabled={busy}
          value={language}
          onChange={(e) => select(e.target.value)}
        >
          <option value="typescript">TypeScript</option>
          <option value="go">Go</option>
        </select>
      </label>
      <label>
        Scope{" "}
        <select
          disabled={busy}
          value={scope}
          onChange={(e) => allow(e.target.value)}
        >
          {[
            "issues:read",
            "issues:write",
            "comments:read",
            "comments:write",
            "tasks:read",
          ].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void run("POST")}
        >
          Create grant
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
      {replay && (
        <p role="status">
          Grant already exists. Revoke it if you did not save the original key.
        </p>
      )}
      {secret && (
        <div className="space-y-2">
          <p>Save this key now. It cannot be shown again.</p>
          <label>
            SDK key{" "}
            <input
              readOnly
              autoComplete="off"
              type={reveal ? "text" : "password"}
              value={secret}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <button type="button" onClick={() => toggle(!reveal)}>
            {reveal ? "Hide key" : "Show key"}
          </button>
          <button
            type="button"
            onClick={() => {
              setSecret("");
              toggle(false);
            }}
          >
            Dismiss
          </button>
        </div>
      )}
      {rows?.length === 0 && <p>No SDK grants.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="space-y-2 border-t pt-3">
          <h3>{row.payload.grantName}</h3>
          <p>
            {row.payload.sdkLanguage} · {row.payload.scopes.join(", ")} ·{" "}
            <span>{row.status}</span>
          </p>
          <dl className="break-all">
            <dt>Grant ID</dt>
            <dd>{row.id}</dd>
            <dt>Key prefix</dt>
            <dd>{row.payload.keyPrefix}</dd>
            <dt>Schema SHA-256</dt>
            <dd>{row.payload.schemaChecksum}</dd>
            <dt>Client SHA-256</dt>
            <dd>{row.payload.sdkChecksum}</dd>
          </dl>
          {row.status === "frozen" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("PATCH", row, "revoke")}
            >
              Revoke grant
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
