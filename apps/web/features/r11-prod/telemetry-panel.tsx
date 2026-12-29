"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";

type WindowRow = {
  tenantId: string;
  id: string;
  version: number;
  payload: {
    traceId: string;
    serviceName: string;
    latencyMs: number;
    sampleReason: string;
    metricsSent: boolean;
    sampled: boolean;
    exported: boolean;
    schemaVersion: number;
  };
};
export function TelemetryPanel({ endpoint }: { endpoint: string }) {
  const id = useWorkspaceId();
  return id ? (
    <Windows workspace={id} endpoint={endpoint} key={id} />
  ) : (
    <p role="status">Select a workspace.</p>
  );
}
function Windows({
  endpoint,
  workspace,
}: {
  endpoint: string;
  workspace: string;
}) {
  const [name, service] = useState("");
  const [ms, duration] = useState("250");
  const [failed, mark] = useState(false);
  const [rows, show] = useState<WindowRow[] | null>(null);
  const [error, fail] = useState("");
  const [degraded, setDegraded] = useState<boolean | null>(null);
  const [busy, pending] = useState(false);
  const key = useRef<{ signature: string; id: string; trace: string } | null>(
    null,
  );
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function cancel() {
    active.current?.abort();
    pending(false);
    fail("");
  }
  async function run(method: "GET" | "POST" | "PATCH", row?: WindowRow) {
    if (busy || getCurrentWsId() !== workspace) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      !controller.signal.aborted && getCurrentWsId() === workspace;
    const headers = new Headers({ "content-type": "application/json" });
    let body: string | undefined;
    if (method === "POST") {
      const signature = JSON.stringify([name, ms, failed]);
      if (key.current?.signature !== signature)
        key.current = {
          signature,
          id: crypto.randomUUID(),
          trace: crypto.randomUUID().replaceAll("-", ""),
        };
      headers.set("idempotency-key", key.current.id);
      body = JSON.stringify({
        schemaVersion: 1,
        serviceName: name,
        traceId: key.current.trace,
        isError: failed,
        latencyMs: Number(ms),
      });
    } else if (row) {
      body = JSON.stringify({
        schemaVersion: 1,
        id: row.id,
        expectedVersion: row.version,
        sink: row.payload.metricsSent ? "traces" : "metrics",
      });
    }
    pending(true);
    fail("");
    try {
      const response = await workspaceRequest(endpoint, {
        method,
        body,
        headers,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
      });
      if (!valid()) return;
      if (response.status === 403 || response.status === 401) {
        show(null);
        setDegraded(null);
        fail("Access denied. Check workspace permissions.");
        return;
      }
      if (response.status === 409) {
        show(null);
        fail("Window changed. Refresh history.");
        return;
      }
      if (response.status === 400) {
        fail("Check service and latency.");
        return;
      }
      if (!response.ok) {
        fail(
          row
            ? "Export not confirmed. Retry the pending delivery."
            : "Request unavailable. Retry safely.",
        );
        return;
      }
      const data = await response.json();
      if (!valid()) return;
      const list: WindowRow[] = method === "GET" ? data.records : [data.record];
      if (
        data.tenantId !== workspace ||
        !Array.isArray(list) ||
        list.some((item) => item.tenantId !== workspace)
      )
        throw Error();
      if (method === "POST") {
        key.current = null;
        service("");
      }
      if (typeof data.degradedMode === "boolean")
        setDegraded(data.degradedMode);
      show((current) =>
        method === "GET"
          ? list.filter((item) => item.payload.schemaVersion === 1)
          : [
              ...list,
              ...(current ?? []).filter((item) => item.id !== list[0]!.id),
            ].slice(0, 100),
      );
    } catch {
      if (valid()) fail("No confirmation. Refresh history before retrying.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Telemetry exports" className="space-y-3">
      <h2 className="font-medium">Telemetry exports</h2>
      {degraded !== null && (
        <span data-testid="health-badge">
          {degraded ? "Degraded Fallback Active" : "Healthy"}
        </span>
      )}
      <p>
        Record one observation and track its delivery. Error and slow traces are
        always included.
      </p>
      <div className="flex flex-wrap gap-3">
        <label>
          Service{" "}
          <input
            className="rounded-md border p-1"
            disabled={busy}
            value={name}
            maxLength={120}
            onChange={(e) => service(e.target.value)}
          />
        </label>
        <label>
          Latency (ms){" "}
          <input
            className="rounded-md border p-1"
            type="number"
            min="0"
            max="600000"
            disabled={busy}
            value={ms}
            onChange={(e) => duration(e.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={failed}
            disabled={busy}
            onChange={(e) => mark(e.target.checked)}
          />{" "}
          Error
        </label>
      </div>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !name.trim() || !ms}
          onClick={() => void run("POST")}
        >
          Record observation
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
      {rows?.length === 0 && <p>No recorded observations.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="space-y-2 border-t pt-3">
          <p>
            {row.payload.serviceName} · {row.payload.latencyMs} ms ·{" "}
            {row.payload.sampleReason}
          </p>
          <code>{row.payload.traceId}</code>
          {row.payload.exported ? (
            <p>Delivery confirmed</p>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("PATCH", row)}
            >
              {row.payload.metricsSent ? "Export trace" : "Export usage"}
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
