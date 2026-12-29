"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";
type EventRow = {
  tenantId: string;
  id: string;
  version: number;
  status: string;
  payload: {
    workflowId: string;
    outboxEventId: string;
    receiptId?: string;
    retryAttempt: number;
    nextAttemptAt?: number;
  };
};
export function WorkflowPanel({ endpoint }: { endpoint: string }) {
  const id = useWorkspaceId();
  return id ? (
    <Events workspace={id} endpoint={endpoint} key={id} />
  ) : (
    <p role="status">Select a workspace.</p>
  );
}
function Events({
  endpoint,
  workspace,
}: {
  endpoint: string;
  workspace: string;
}) {
  const [name, change] = useState("");
  const [rows, show] = useState<EventRow[] | null>(null);
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const key = useRef<{ workflow: string; id: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function cancel() {
    active.current?.abort();
    pending(false);
    fail("");
  }
  async function run(method: "GET" | "POST" | "PATCH", row?: EventRow) {
    if (busy || getCurrentWsId() !== workspace) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      !controller.signal.aborted && getCurrentWsId() === workspace;
    const headers = new Headers({ "content-type": "application/json" });
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(8000),
    ]);
    pending(true);
    fail("");
    try {
      const steps = !row
        ? [method]
        : row.payload.retryAttempt >= 4
          ? ["redrive"]
          : ["claim", "deliver"];
      let current = row;
      for (const action of steps) {
        if (!valid()) return;
        let body: string | undefined;
        if (method === "POST") {
          if (key.current?.workflow !== name)
            key.current = { workflow: name, id: crypto.randomUUID() };
          headers.set("idempotency-key", key.current.id);
          body = JSON.stringify({
            schemaVersion: 1,
            workflowId: name,
            eventType: "com.kestrel.r11.workflow.triggered.v1",
            eventData: { source: "ui" },
          });
        } else if (current)
          body = JSON.stringify({
            schemaVersion: 1,
            id: current.id,
            expectedVersion: current.version,
            action,
          });
        const response = await workspaceRequest(endpoint, {
          method,
          body,
          headers,
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (!valid()) return;
        if (response.status === 403 || response.status === 401) {
          show(null);
          fail("Access denied. Check workspace permissions.");
          return;
        }
        if (response.status === 409) {
          fail(
            "Event changed or still leased. Refresh history before retrying.",
          );
          return;
        }
        if (response.status === 400) {
          fail("Check the workflow ID.");
          return;
        }
        if (!response.ok) {
          fail(
            current
              ? "Delivery unconfirmed. The event remains queued."
              : "Request unavailable. Retry safely.",
          );
          return;
        }
        const data = await response.json();
        if (!valid()) return;
        const list: EventRow[] =
          method === "GET" ? data.records : [data.record];
        if (
          data.tenantId !== workspace ||
          !Array.isArray(list) ||
          list.some(
            (item) =>
              item.tenantId !== workspace || (row && item.id !== row.id),
          )
        )
          throw Error();
        if (method === "POST") {
          key.current = null;
          change("");
        }
        show((old) =>
          method === "GET"
            ? list
            : [
                ...list,
                ...(old ?? []).filter((item) => item.id !== list[0]!.id),
              ].slice(0, 100),
        );
        current = list[0];
        if (action === "claim" && current?.status !== "retrying") break;
      }
    } catch {
      if (valid()) fail("No confirmation. Refresh history before retrying.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Workflow deliveries" className="space-y-3">
      <h2 className="font-medium">Workflow deliveries</h2>
      <p>
        Queue a workflow event. The receiver must confirm delivery.
        Administrators can retry pending events.
      </p>
      <label>
        Workflow ID{" "}
        <input
          className="rounded-md border p-1"
          disabled={busy}
          value={name}
          maxLength={128}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void run("POST")}
        >
          Queue event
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
      {rows?.length === 0 && <p>No queued events.</p>}
      {rows?.map((item) => (
        <article key={item.id} className="space-y-2 border-t pt-3">
          <p>
            {item.payload.workflowId} · {item.status} · attempts{" "}
            {item.payload.retryAttempt}
          </p>
          <code>{item.payload.outboxEventId}</code>
          {item.status === "delivered" ? (
            <p>Receipt {item.payload.receiptId}</p>
          ) : (
            <>
              {item.payload.nextAttemptAt ? (
                <p>
                  Retry after{" "}
                  {new Date(item.payload.nextAttemptAt).toISOString()}
                </p>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("PATCH", item)}
              >
                {item.payload.retryAttempt >= 4 ? "Requeue" : "Deliver event"}
              </button>
            </>
          )}
        </article>
      ))}
    </section>
  );
}
