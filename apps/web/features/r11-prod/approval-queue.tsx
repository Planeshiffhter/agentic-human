"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { workspaceRequest } from "./workspace-request";

interface Policy {
  id: string;
  status: string;
  version: number;
  payloadJson: {
    toolName?: string;
    requestedScope?: string;
    rationale?: string;
  };
}

export function ApprovalQueue({ endpoint }: { endpoint: string }) {
  const [items, setItems] = useState<Policy[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const retry = useRef<{ body: string; key: string } | null>(null);
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(
    async (mutation?: RequestInit) => {
      active.current?.abort();
      let accepted = false;
      const controller = new AbortController();
      active.current = controller;
      const { signal } = controller;
      setBusy(true);
      setError("");
      try {
        if (mutation) {
          const res = await workspaceRequest(endpoint, { ...mutation, signal });
          if (!res.ok)
            throw new Error(
              res.status === 409
                ? "Policy changed. Refresh before retrying."
                : res.status === 403
                  ? "You no longer have permission to review this queue."
                  : "Could not save the decision. Refresh and retry.",
            );
          if (mutation.method === "POST") {
            retry.current = null;
            accepted = true;
          }
        }
        const res = await workspaceRequest(endpoint, {
          method: "GET",
          signal,
          cache: "no-store",
        });
        if (!res.ok)
          throw new Error("Queue unavailable. Check your workspace access.");
        const data = await res.json();
        if (!signal.aborted) setItems(data.items);
        return !signal.aborted;
      } catch (err) {
        if (!signal.aborted) {
          setItems([]);
          setError(err instanceof Error ? err.message : "Queue unavailable.");
        }
        return accepted && !signal.aborted;
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    },
    [endpoint],
  );

  useEffect(() => {
    void refresh();
    return () => active.current?.abort();
  }, [refresh]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = JSON.stringify({
      schemaVersion: 1,
      toolName: String(fields.get("tool")).trim(),
      requestedScope: String(fields.get("scope")).trim(),
      rationale: String(fields.get("reason")).trim(),
      policyNodes: ["auth", "allow"],
      policyEdges: [{ from: "auth", to: "allow" }],
      decision: "pending",
    });
    if (retry.current?.body !== body)
      retry.current = { body, key: crypto.randomUUID() };
    if (
      await refresh({
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "idempotency-key": retry.current.key,
        },
      })
    )
      form.reset();
  }

  function review(item: Policy, status: "approved" | "rejected") {
    void refresh({
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: item.id,
        expectedVersion: item.version,
        status,
      }),
    });
  }

  const button =
    "rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-50";
  return (
    <section
      aria-label="Tool approval policies"
      aria-busy={busy}
      className="space-y-4"
    >
      <p className="text-sm">
        Review the exact tool and scope. Live calls require separate approval in
        the connected app.
      </p>
      <form onSubmit={submit}>
        <fieldset
          disabled={busy}
          className="flex flex-wrap items-end gap-3 text-sm"
        >
          {(
            [
              ["tool", "Tool", 128],
              ["scope", "Requested scope", 256],
              ["reason", "Reason", 500],
            ] as const
          ).map(([name, label, maxLength]) => (
            <label key={name} className="grid gap-1">
              {label}
              <input
                name={name}
                required
                pattern={".*\\S.*"}
                maxLength={maxLength}
                className="rounded-md border px-3 py-2"
              />
            </label>
          ))}
          <button type="submit" className={button}>
            Request review
          </button>
          <button
            type="button"
            className={button}
            onClick={() => void refresh()}
          >
            Refresh queue
          </button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {busy ? (
        <p role="status">Updating queue…</p>
      ) : (
        !error && !items.length && <p>No policies in this workspace.</p>
      )}
      {!busy && (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-md border p-4">
              <p className="font-medium">
                {item.payloadJson.toolName} · {item.payloadJson.requestedScope}
              </p>
              <p className="text-sm">{item.payloadJson.rationale}</p>
              <p className="text-sm text-muted-foreground">
                {item.status === "consumed" ? "Dispatch reserved" : item.status}{" "}
                · {item.id}
              </p>
              {item.status === "pending" && (
                <div className="mt-2 flex gap-2">
                  <button
                    className={button}
                    onClick={() => review(item, "approved")}
                  >
                    Approve policy
                  </button>
                  <button
                    className={button}
                    onClick={() => review(item, "rejected")}
                  >
                    Reject policy
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
