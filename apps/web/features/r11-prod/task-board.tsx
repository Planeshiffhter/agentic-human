"use client";
import { useRef, useState, type FormEvent } from "react";
import { workspaceRequest } from "./workspace-request";
import { useRoomSnapshot } from "./use-room-snapshot";
type Task = {
  id: string;
  version: number;
  status: string;
  payloadJson: {
    taskTitle: string;
    priority: string;
    agentPool: string;
    lease?: { workerId: string; expiresAt: number } | null;
  };
};
export function TaskBoard({ endpoint }: { endpoint: string }) {
  const [revision, reload] = useState(0);
  const [title, setTitle] = useState("");
  const [pool, setPool] = useState("default");
  const [priority, setPriority] = useState("normal");
  const [busy, setBusy] = useState(false);
  const [message, notify] = useState("");
  const pending = useRef<{ key: string; body: string } | null>(null);
  const { state, items } = useRoomSnapshot<Task>(endpoint, revision);
  async function enqueue(event: FormEvent) {
    event.preventDefault();
    if (busy || !title.trim() || !pool.trim()) return;
    const body = JSON.stringify({
      schemaVersion: 1,
      taskTitle: title.trim(),
      agentPool: pool.trim(),
      priority,
    });
    if (pending.current?.body !== body)
      pending.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    notify("");
    try {
      const response = await workspaceRequest(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": pending.current.key,
        },
        body,
        signal: AbortSignal.timeout(6000),
        redirect: "error",
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          notify("Operator access required.");
          reload((v) => v + 1);
          return;
        }
        if (response.status === 409) {
          notify(
            "The request key conflicts with an existing task. Refresh the board.",
          );
          return;
        }
        throw Error();
      }
      pending.current = null;
      setTitle("");
      reload((v) => v + 1);
      notify("Task queued.");
    } catch {
      notify("No confirmation. Submit the same task again to retry safely.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4" aria-label="Daemon tasks">
      <form onSubmit={enqueue} className="flex flex-wrap gap-3">
        <label>
          Task{" "}
          <input
            value={title}
            maxLength={200}
            required
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Pool{" "}
          <input
            value={pool}
            maxLength={100}
            required
            disabled={busy}
            onChange={(e) => setPool(e.target.value)}
          />
        </label>
        <label>
          Priority{" "}
          <select
            value={priority}
            disabled={busy}
            onChange={(e) => setPriority(e.target.value)}
          >
            {["low", "normal", "high", "critical"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={busy || state !== "ready" || !pool.trim() || !title.trim()}
        >
          {busy ? "Submitting…" : "Queue task"}
        </button>
      </form>
      {message && <p role="status">{message}</p>}
      <button type="button" onClick={() => reload((v) => v + 1)}>
        Refresh board
      </button>
      {state === "denied" ? (
        <p role="alert">Workspace access required.</p>
      ) : state === "error" ? (
        <p role="alert">Task updates interrupted. Refresh the board.</p>
      ) : state === "loading" ? (
        <p role="status">Connecting…</p>
      ) : !items.length ? (
        <p>No tasks in this workspace.</p>
      ) : (
        <ul>
          {items.map(({ id, payloadJson: p, status }) => (
            <li key={id} className="border-b py-2">
              <strong>{p.taskTitle}</strong> · {p.agentPool} · {p.priority} ·{" "}
              {status}
              {p.lease && (
                <>
                  {" "}
                  · {p.lease.workerId} · lease deadline{" "}
                  <time dateTime={new Date(p.lease.expiresAt).toISOString()}>
                    {new Date(p.lease.expiresAt).toLocaleString()}
                  </time>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
