"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { workspaceRequest } from "./workspace-request";

const fields = {
  sourceRepo: "Source repository",
  sourceSha: "Source commit",
  targetRepo: "Recipient repository",
  targetBase: "Recipient base commit",
  summary: "Context to share",
};
type Draft = Record<keyof typeof fields, string>;
type Props = { endpoint: string; refresh: () => Promise<void> };
async function deliveryKey(data: Draft) {
  const content = Object.keys(fields).map((k) => data[k as keyof Draft]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(content)),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function HandoffForm({ endpoint, refresh }: Props) {
  const [pending, setPending] = useState(false);
  const [message, notify] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      current.current?.abort();
      current.current = null;
    },
    [],
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current.current) return;
    const values = new FormData(event.currentTarget);
    const data = Object.fromEntries(
      Object.keys(fields).map((k) => [k, String(values.get(k) ?? "").trim()]),
    ) as Draft;
    const controller = new AbortController();
    current.current = controller;
    setPending(true);
    notify("Saving the handoff…");
    try {
      const key = await deliveryKey(data);
      async function send(method: "POST" | "PATCH", body: unknown) {
        const response = await workspaceRequest(endpoint, {
          method,
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
          headers: {
            "content-type": "application/json",
            "idempotency-key": key,
          },
          body: JSON.stringify(body),
        });
        if (response.status === 401 || response.status === 403)
          throw Error(
            "Access denied. Check the workspace role and configured repository pair.",
          );
        if (response.status === 409)
          throw Error(
            "The destination or stored receipt conflicts with this delivery.",
          );
        if (response.status === 400)
          throw Error("Check the repository names, commit IDs and summary.");
        if (!response.ok)
          throw Error(
            "Delivery unconfirmed. Retry with the same input to reconcile the existing branch.",
          );
        return (await response.json()).record;
      }
      const row = await send("POST", {
        ...data,
        schemaVersion: 1,
        forge: "github",
      });
      if (controller.signal.aborted) return;
      notify("Verifying the recipient commit…");
      const result =
        row.status === "delivered"
          ? row
          : await send("PATCH", {
              id: row.id,
              schemaVersion: 1,
              action: "deliver",
              expectedVersion: row.version,
            });
      if (result.status !== "delivered" || !result.payload.receipt?.commit)
        throw Error("Receipt unavailable. Retry the same input.");
      notify("Verified recipient commit " + result.payload.receipt.commit);
    } catch (e) {
      if (current.current)
        notify(
          controller.signal.aborted
            ? "Stopped locally. A remote branch may exist. Retry the same input to verify it."
            : e instanceof Error && e.name === "Error"
              ? e.message
              : "Delivery interrupted. Retry with the same input.",
        );
    } finally {
      if (current.current === controller) {
        current.current = null;
        setPending(false);
        await refresh();
      }
    }
  }
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      aria-label="Signed GitHub handoff"
      onSubmit={submit}
    >
      <h3 className="font-medium">Signed GitHub handoff</h3>
      <p className="text-sm">
        This creates a new branch on the recipient repository. Its commit
        message includes the context, workspace and sender ID. Keep secrets out
        of the summary.
      </p>
      <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
        {Object.entries(fields).map(([key, label]) => (
          <label className="grid gap-1 text-sm" key={key}>
            {label}
            {key === "summary" ? (
              <textarea
                required
                name={key}
                maxLength={2048}
                className="rounded-md border p-2"
              />
            ) : (
              <input
                required
                name={key}
                pattern={key.endsWith("Repo") ? undefined : "[0-9a-f]{40}"}
                placeholder={
                  key.endsWith("Repo")
                    ? "owner/repository"
                    : "40-character commit SHA"
                }
                className="rounded-md border p-2"
              />
            )}
          </label>
        ))}
      </fieldset>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-primary px-3 py-2 text-primary-foreground"
      >
        Deliver signed handoff
      </button>
      {pending && (
        <button type="button" onClick={() => current.current?.abort()}>
          Cancel request
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
