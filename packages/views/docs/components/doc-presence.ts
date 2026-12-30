import * as Y from "yjs";
import type { DocSession } from "./doc-live-session";

// Offsets count UTF-16 code units across text nodes in document order.
// Never send text, user names, arbitrary awareness fields or remote cursors.
export function caretOffset(doc: Y.Doc, root: Y.XmlFragment, head: unknown) {
  if (!head) return null;
  try {
    const pos = Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromJSON(head),
      doc,
    );
    if (!pos) return null;
    let offset = 0;
    for (const node of root.createTreeWalker(() => true)) {
      if (node instanceof Y.XmlText) {
        if (pos.type === node) return offset + pos.index;
        offset += node.length;
      }
    }
  } catch {
    return null;
  }
  return null;
}
type Source = Pick<DocSession, "ydoc" | "watchAwareness"> & {
  provider: {
    awareness?: { getLocalState: () => Record<string, unknown> | null } | null;
  };
};
export function publishPresence(
  session: Source,
  root: Y.XmlFragment,
  docId: string,
  workspace: string,
) {
  const roomId = "doc-" + docId,
    sessionId = crypto.randomUUID();
  let tick = 0,
    lastSent = 0,
    previous: number | null | undefined;
  let inflight: AbortController | undefined;
  let stopped = false,
    dirty = true;
  const unsubscribe = session.watchAwareness(() => {
    dirty = true;
  });
  function notify(leave: boolean) {
    if (
      !leave &&
      (stopped || inflight || (!dirty && Date.now() - lastSent < 10000))
    )
      return;
    const state = session.provider.awareness?.getLocalState();
    const cursor = state?.cursor as { head?: unknown } | undefined;
    const offset = leave ? null : caretOffset(session.ydoc, root, cursor?.head);
    dirty = false;
    if (!leave && previous === offset && Date.now() - lastSent < 10000) return;
    previous = offset;
    lastSent = Date.now();
    const identity = { sessionId, roomId, tick: ++tick };
    const body = leave
      ? identity
      : {
          ...identity,
          schemaVersion: 1,
          cursorOffset: offset ?? 0,
          statusLabel: offset === null ? "idle" : "co-editing",
          vectorClock: { [sessionId]: tick },
        };
    const active = new AbortController();
    inflight = active;
    const read = (name: string) => document.cookie.split(/;\s*/).find(pair => pair.startsWith(name + "="))?.slice(name.length + 1);
    const csrf = read("multica_csrf_session") || read("multica_csrf");
    void fetch("/api/v2/r11/co-editing-presence", {
      method: leave ? "DELETE" : "POST",
      credentials: "same-origin",
      redirect: "error",
      keepalive: leave,
      headers: {
        "content-type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
        "x-workspace-id": workspace,
        "idempotency-key": sessionId + "-" + tick,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([active.signal, AbortSignal.timeout(4000)]),
    })
      .then((response) => {
        if ([401, 403, 404, 409].includes(response.status)) stopped = true;
      })
      .catch(() => {
        /* The room expires unreachable sessions. */
      })
      .finally(() => {
        if (active === inflight) inflight = undefined;
      });
  }
  notify(false);
  const timer = setInterval(() => notify(false), 1000);
  return () => {
    clearInterval(timer);
    unsubscribe();
    inflight?.abort();
    if (!stopped) notify(true);
    stopped = true;
  };
}
