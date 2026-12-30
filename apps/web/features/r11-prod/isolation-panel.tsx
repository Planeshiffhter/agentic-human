"use client";

import { getCurrentWsId, subscribeToCurrentWsId } from "@multica/core/platform";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { workspaceRequest } from "./workspace-request";

type Row = {
  id: string;
  tenantId: string;
  version: number;
  status: string;
  payload: { isolateName: string; capabilities: string[] };
};

export function IsolationPanel({ endpoint }: { endpoint: string }) {
  const workspace = useSyncExternalStore(
    subscribeToCurrentWsId,
    getCurrentWsId,
    () => null,
  );
  if (!workspace)
    return <p role="status">Select a workspace to view isolates.</p>;
  return (
    <WorkspaceIsolates
      key={workspace}
      workspace={workspace}
      endpoint={endpoint}
    />
  );
}

function WorkspaceIsolates({
  workspace,
  endpoint,
}: {
  workspace: string;
  endpoint: string;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [label, setLabel] = useState("");
  const [pending, setPending] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  const retry = useRef<{ label: string; key: string } | null>(null);
  const run = useCallback(
    async (method = "GET", row?: Row, label?: string) => {
      if (getCurrentWsId() !== workspace) return;
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      const signal = controller.signal;
      const valid = () =>
        current.current === controller &&
        !signal.aborted &&
        getCurrentWsId() === workspace;
      setPending(true);
      setError("");
      setMessage("");
      async function read(url: string, init: RequestInit) {
        if (!valid()) throw new Error();
        const res = await workspaceRequest(url, {
          ...init,
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        });
        if (res.status === 403 || res.status === 401)
          throw new Error("Access denied. Check workspace membership.");
        if (res.status === 409)
          throw new Error("The isolate changed. Refresh before retrying.");
        if (!res.ok)
          throw new Error(
            "Request failed. Retry when the service is available.",
          );
        const data = await res.json();
        if (!valid() || data.tenantId !== workspace)
          throw new Error("Workspace changed. Refresh to continue.");
        return data;
      }
      try {
        if (method === "export" && row) {
          const data = await read(
            endpoint +
              "?export=" +
              encodeURIComponent(row.id) +
              "&version=" +
              row.version,
            { method: "GET" },
          );
          if (!valid() || data.id !== row.id || data.version !== row.version)
            throw new Error("Export does not match the selected version.");
          const url = URL.createObjectURL(
            new Blob([JSON.stringify(data, null, 2)], {
              type: "application/json",
            }),
          );
          try {
            const link = document.createElement("a");
            link.href = url;
            link.download = "isolation-" + row.id + ".json";
            link.click();
          } finally {
            URL.revokeObjectURL(url);
          }
          setMessage("Downloaded the signed workspace manifest.");
          return;
        }
        if (method !== "GET") {
          const headers = new Headers({ "Content-Type": "application/json" });
          const request: Record<string, unknown> = { schemaVersion: 1 };
          if (method === "POST" && label) {
            if (retry.current?.label !== label)
              retry.current = { label, key: crypto.randomUUID() };
            headers.set("Idempotency-Key", retry.current.key);
            Object.assign(request, {
              isolateName: label,
              runtimeKind: "wasm",
              abiVersion: "v2",
              capabilities: ["tenant:kv:read", "tenant:export"],
            });
          } else if (row) {
            Object.assign(request, {
              id: row.id,
              expectedVersion: row.version,
            });
            if (method === "PATCH")
              request.status =
                row.status === "suspended" ? "isolated" : "suspended";
          }
          await read(endpoint, {
            method,
            headers,
            body: JSON.stringify(request),
          });
          if (!valid()) return;
          if (method === "POST") {
            retry.current = null;
            setLabel("");
          }
          setMessage(
            method === "DELETE"
              ? "Isolate removed."
              : "Workspace isolate saved.",
          );
        }
        const response = await read(endpoint, { method: "GET" });
        if (!valid()) return;
        if (
          !Array.isArray(response.records) ||
          response.records.some((r: Row) => r.tenantId !== workspace)
        )
          throw new Error("Invalid workspace response.");
        setRows(response.records);
      } catch (cause) {
        if (valid()) {
          setRows([]);
          setMessage("");
          setError(
            cause instanceof Error && !(cause instanceof DOMException)
              ? cause.message
              : "Request interrupted. Refresh and try again.",
          );
        }
      } finally {
        if (valid()) setPending(false);
      }
    },
    [endpoint, workspace],
  );
  useEffect(() => {
    void run();
    return () => current.current?.abort();
  }, [run]);
  return (
    <section aria-label="Workspace isolates" className="space-y-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending && label.trim())
            void run("POST", undefined, label.trim());
        }}
      >
        <label>
          Isolate name{" "}
          <input
            className="rounded-md border px-2 py-1"
            maxLength={160}
            required
            disabled={pending}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <button
          className="rounded-md bg-primary px-3 text-primary-foreground"
          disabled={pending || !label.trim()}
        >
          Create isolate
        </button>
        {pending ? (
          <button
            type="button"
            onClick={() => {
              current.current?.abort();
              setRows([]);
              setPending(false);
              setMessage(
                "Request cancelled. Refresh to confirm the current state.",
              );
            }}
          >
            Cancel
          </button>
        ) : (
          <button type="button" onClick={() => void run()}>
            Refresh
          </button>
        )}
      </form>
      {pending ? (
        <p role="status">Checking workspace…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          {message && <p role="status">{message}</p>}
          {rows.length === 0 ? (
            <p>No isolates in this workspace.</p>
          ) : (
            <ul>
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center gap-4 border-b py-2"
                >
                  <strong>{row.payload.isolateName}</strong>
                  <span>
                    {row.status} · v{row.version}
                  </span>
                  <button type="button" onClick={() => void run("PATCH", row)}>
                    {row.status === "suspended" ? "Resume" : "Suspend"}
                  </button>
                  <button
                    type="button"
                    disabled={
                      row.status === "suspended" ||
                      !row.payload.capabilities.includes("tenant:export")
                    }
                    onClick={() => void run("export", row)}
                  >
                    Export manifest
                  </button>
                  <button type="button" onClick={() => void run("DELETE", row)}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
