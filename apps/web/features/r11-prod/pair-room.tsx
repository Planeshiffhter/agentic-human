"use client";
import { useEffect, useRef, useState } from "react";
import { PairCall } from "./pair-call";

export function PairRoom({ endpoint }: { endpoint: string }) {
  const player = useRef<HTMLVideoElement>(null);
  const call = useRef<PairCall | null>(null);
  const [live, setLive] = useState(false);
  const [peer, setPeer] = useState("");
  const [invite, setInvite] = useState("");
  const [notice, setNotice] = useState("No call in progress.");
  const [session, setSession] = useState("");
  const [screen, setScreen] = useState(false);
  useEffect(
    () => () => {
      const current = call.current;
      call.current = null;
      current?.stop();
    },
    [],
  );
  function connect(join: boolean) {
    const value = (join ? invite : peer).trim();
    if (!value || !player.current || call.current) return;
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) {
      setNotice(
        join ? "Check the session ID." : "Check the workspace user ID.",
      );
      return;
    }
    try {
      const active = new PairCall(
        endpoint,
        player.current,
        (message, id, closed) => {
          if (active !== call.current) return;
          setNotice(message);
          setSession(id ?? "");
          if (closed) {
            call.current = null;
            setLive(false);
            setScreen(false);
          }
        },
      );
      call.current = active;
      setNotice("Requesting access…");
      setLive(true);
      void active.start(value, join, !join && screen);
    } catch {
      setNotice("Calling is unavailable in this browser.");
    }
  }
  const action =
    "rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-50";
  return (
    <section aria-label="Voice and screen sharing" className="grid gap-4">
      <p className="text-sm">
        Two workspace members can call directly for up to 30 minutes. Your
        microphone starts only after permission. You can share one tab or window
        when inviting someone.
      </p>
      <fieldset disabled={live} className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2 rounded-lg border p-4">
          <label className="grid gap-1 text-sm">
            Partner’s workspace user ID
            <input
              className="rounded-md border px-3 py-2"
              value={peer}
              onChange={(e) => setPeer(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={screen}
              onChange={(e) => setScreen(e.target.checked)}
            />
            Share one tab or window
          </label>
          <button
            type="button"
            disabled={!peer.trim()}
            className={action}
            onClick={() => connect(false)}
          >
            Start call
          </button>
        </div>
        <div className="grid gap-2 rounded-lg border p-4">
          <label className="grid gap-1 text-sm">
            Invitation session ID
            <input
              className="rounded-md border px-3 py-2"
              value={invite}
              onChange={(e) => setInvite(e.target.value)}
            />
          </label>
          <p className="text-sm text-muted-foreground">
            Invitations expire in two minutes. Joining shares audio only.
          </p>
          <button
            type="button"
            disabled={!invite.trim()}
            className={action}
            onClick={() => connect(true)}
          >
            Join call
          </button>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">
          {notice}{" "}
          {session && <code className="select-all break-all">{session}</code>}
        </p>
        <button
          type="button"
          className={action}
          disabled={!live}
          onClick={() => call.current?.stop()}
        >
          Leave call
        </button>
      </div>
      <video
        className="aspect-video w-full rounded-lg bg-black"
        hidden={!live}
        ref={player}
        playsInline
        autoPlay
        controls
        aria-label="Partner audio and screen"
      />
    </section>
  );
}
