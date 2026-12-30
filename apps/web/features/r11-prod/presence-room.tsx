"use client";
import { useEffect, useState } from "react";
import { useRoomSnapshot } from "./use-room-snapshot";
type Presence = {
  id: string;
  actorId: string;
  actorType?:"member"|"agent";
  cursorOffset: number;
  statusLabel: string;
  expiresAt: number;
};
export function PresenceRoom({ endpoint }: { endpoint: string }) {
  const [input, setInput] = useState("room-main");
  const [room, select] = useState("room-main");
  const [revision, refresh] = useState(0);
  const [now, tick] = useState(() => Date.now());
  const { state, items } = useRoomSnapshot<Presence>(
    endpoint + "?roomId=" + encodeURIComponent(room),
    revision,
  );
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const active = items.filter((item) => item.expiresAt > now);
  return (
    <section className="space-y-3" aria-label="Room presence">
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const next = input.trim();
          if (!next) return;
          select(/^[0-9a-f-]{36}$/i.test(next) ? "doc-" + next : next);
          refresh((x) => x + 1);
        }}
      >
        <label>
          Room or document ID{" "}
          <input
            maxLength={80}
            required
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <button type="submit" disabled={!input.trim()}>
          Connect
        </button>
      </form>
      <p>Following {room}</p>
      {state === "loading" ? (
        <p role="status">Connecting…</p>
      ) : state === "denied" ? (
        <p role="alert">Room access required.</p>
      ) : state === "error" ? (
        <p role="alert">Connection interrupted. Connect again to retry.</p>
      ) : !active.length ? (
        <p>No active editors.</p>
      ) : (
        <ul>
          {active.map((item) => (
            <li key={item.id} className="py-2 border-b">
              <strong>{item.actorType==="agent"?"Agent "+item.actorId.slice(6):item.actorId}</strong> · {item.statusLabel}{" "}
              {item.statusLabel !== "idle" && <>· cursor {item.cursorOffset}</>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
