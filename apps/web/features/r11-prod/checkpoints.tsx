"use client";
import { useRef, useState } from "react";
import { workspaceRequest } from "./workspace-request";

type Stamp = {
  id: string;
  payloadJson: {
    revision: number;
    stateSha256: string;
    bytes: number;
    document: string;
  };
};

export function Checkpoints({ endpoint }: { endpoint: string }) {
  const [room, setRoom] = useState("");
  const [items, setItems] = useState<Stamp[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<string | null>(null);
  async function run(save: boolean) {
    const id = room.trim();
    if (!id || busy) return;
    setBusy(true);
    setError("");
    try {
      if (save) {
        const key = (attempt.current ??= crypto.randomUUID());
        const response = await workspaceRequest(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": key,
          },
          body: JSON.stringify({
            schemaVersion: 1,
            roomId: id,
            documentTitle: id,
            nodes: ["sync", "save"],
            edges: [{ from: "sync", to: "save" }],
          }),
        });
        if (!response.ok) {
          const failed = await response.json();
          if (
            response.status === 503 &&
            failed.error?.code === "OWN06_PROVIDER_UNAVAILABLE"
          ) {
            setItems(failed.lastVerified ? [failed.lastVerified] : []);
            setError(
              failed.lastVerified
                ? "Save unconfirmed. Showing the last verified revision. Retry when connected."
                : "Save unconfirmed. Retry when connected.",
            );
            return;
          }
          throw new Error(failed.error?.code ?? "Retry checkpoint");
        }
        await response.json();
        attempt.current = null;
      }
      const result = await workspaceRequest(
        endpoint + "?roomId=" + encodeURIComponent(id),
        {
          method: "GET",
          cache: "no-store",
        },
      );
      const reply = await result.json();
      if (!result.ok)
        throw new Error(reply.error?.code ?? "Unable to read checkpoints");
      setItems(reply.items);
    } catch (reason) {
      setItems([]);
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to confirm checkpoint",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Live document checkpoints"
      className="space-y-3 rounded-md border p-4"
    >
      <h2 className="font-medium">Live document checkpoints</h2>
      <p className="text-sm text-muted-foreground">
        Save the current shared document and verify its revision after
        reconnecting.
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(true);
        }}
      >
        <input
          aria-label="Document ID"
          disabled={busy}
          className="min-w-72 rounded-md border px-3 py-2"
          required
          value={room}
          placeholder="Document ID"
          onChange={(event) => {
            setRoom(event.target.value);
            attempt.current = null;
            setItems([]);
            setError("");
          }}
        />
        <button
          disabled={!room.trim() || busy}
          className="rounded-md border px-3 py-1"
        >
          Save checkpoint
        </button>
        <button
          disabled={!room.trim() || busy}
          type="button"
          className="rounded-md border px-3 py-1"
          onClick={() => void run(false)}
        >
          Read history
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {items.map(({ id, payloadJson: p }) => (
        <p key={id} className="break-all font-mono text-xs">
          Revision {p.revision} · {p.bytes} bytes · SHA-256 {p.stateSha256}
        </p>
      ))}
    </section>
  );
}
