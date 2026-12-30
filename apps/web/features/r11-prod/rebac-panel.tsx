"use client";
import { useEffect, useState, useRef } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";
type Receipt = {
  id: string;
  tenantId: string;
  version: number;
  payload: { object: string; outboxEventId: string };
};

export function RebacPanel({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return workspace ? (
    <Permissions key={workspace} workspace={workspace} endpoint={endpoint} />
  ) : (
    <p role="status">Select a workspace.</p>
  );
}

function Permissions({
  endpoint,
  workspace,
}: {
  endpoint: string;
  workspace: string;
}) {
  const [object, select] = useState("workspace:self");
  const [rows, show] = useState<Receipt[] | null>(null);
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const [degraded, offline] = useState(false);
  const ticket = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function cancel() {
    active.current?.abort();
    pending(false);
    show(null);
    offline(false);
    fail("");
  }
  async function run(
    method: "POST" | "PATCH" | "DELETE" | "GET",
    row?: Receipt,
  ) {
    if (getCurrentWsId() !== workspace) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      getCurrentWsId() === workspace && !controller.signal.aborted;
    pending(true);
    fail("");
    show(null);
    offline(false);
    async function call(path: string, init: RequestInit) {
      if (!valid()) throw Error();
      const response = await workspaceRequest(path, {
        ...init,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
      });
      if (response.status === 401 || response.status === 403)
        throw Error(
          "Access denied. Check the workspace and resource permission.",
        );
      if (response.status === 409)
        throw Error("This receipt changed. Refresh the history.");
      if (response.status === 400)
        throw Error("Use a valid workspace or resource ID.");
      if (!response.ok) throw Error("Authorization unavailable. Retry safely.");
      const data = await response.json();
      if (data.tenantId !== workspace) throw Error("Workspace changed.");
      return data;
    }
    try {
      if (method !== "GET") {
        const headers = new Headers({ "content-type": "application/json" });
        if (method === "POST")
          headers.set(
            "idempotency-key",
            (ticket.current ??= crypto.randomUUID()),
          );
        const body = row
          ? { schemaVersion: 1, id: row.id, expectedVersion: row.version }
          : { schemaVersion: 1, object, relation: "edit" };
        await call(endpoint, { method, headers, body: JSON.stringify(body) });
        if (!valid()) return;
        if (method === "POST") ticket.current = null;
      }
      const data = await call(
        endpoint + "?object=" + encodeURIComponent(object),
        { method: "GET" },
      );
      if (!valid()) return;
      if (
        !Array.isArray(data.records) ||
        data.records.some(
          (r: Receipt) =>
            r.tenantId !== workspace || r.payload.object !== object,
        )
      )
        throw Error("Invalid receipt.");
      show(data.records);
      offline(Boolean(data.degradedMode));
    } catch (e) {
      if (valid())
        fail(
          e instanceof Error && e.message.startsWith("Access denied")
            ? e.message
            : e instanceof Error &&
                /^(Use a valid|This receipt changed|Authorization unavailable)/.test(
                  e.message,
                )
              ? e.message
              : "No confirmation. Retry the same request.",
        );
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Resource permissions" className="grid gap-4">
      <h2 className="font-medium">Resource permissions</h2>
      <p>
        Check your current edit permission. Each verified receipt records a
        point-in-time decision.
      </p>
      <label>
        Resource ID{" "}
        <input
          className="rounded-md border px-2 py-1"
          value={object}
          maxLength={104}
          onChange={(e) => {
            cancel();
            ticket.current = null;
            select(e.target.value);
          }}
        />
      </label>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !object || degraded}
          onClick={() => void run("POST")}
        >
          Verify edit access
        </button>
        <button
          type="button"
          disabled={busy || !object}
          onClick={() => void run("GET")}
        >
          Refresh history
        </button>
        {busy && (
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      {busy && <p role="status">Checking permission…</p>}
      {error && <p role="alert">{error}</p>}
      {degraded && (
        <p role="status">
          Showing cached permission for up to 60 seconds. Refresh to enable
          changes.
        </p>
      )}
      {rows?.length === 0 && <p>No receipts for this resource.</p>}
      <ul>
        {rows?.map((row) => (
          <li key={row.id} className="flex flex-wrap gap-3">
            <span>
              {row.payload.object} · revision {row.version}
            </span>
            <code>{row.payload.outboxEventId}</code>
            <button
              type="button"
              disabled={busy || degraded}
              onClick={() => void run("PATCH", row)}
            >
              Recheck
            </button>
            <button
              type="button"
              disabled={busy || degraded}
              onClick={() => void run("DELETE", row)}
            >
              Delete receipt
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
