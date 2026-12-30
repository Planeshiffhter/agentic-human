"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { getCurrentWsId, subscribeToCurrentSlug } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";
type Snapshot<T> = {
  state: "loading" | "denied" | "error" | "ready";
  items: T[];
};

// Each response contains one authorized snapshot and a refresh notification.
// Never reuse a snapshot after changing room or losing authorization.
export function useRoomSnapshot<T>(endpoint: string, revision: number) {
  const workspace = useSyncExternalStore(
    subscribeToCurrentSlug,
    getCurrentWsId,
    () => null,
  );
  const [result, set] = useState<
    Snapshot<T> & {
      endpoint: string;
      revision: number;
      workspace: string | null;
    }
  >();
  useEffect(() => {
    const session = new AbortController();
    const { signal } = session;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    function publish(state: Snapshot<T>["state"], items: T[] = []) {
      if (!signal.aborted && workspace === getCurrentWsId())
        set({ endpoint, revision, workspace, state, items });
    }
    function interrupted(retryAfter: string | null = null) {
      if (signal.aborted || workspace !== getCurrentWsId()) return;
      publish("error");
      if (failures >= 3) return;
      const jitter = (0.5 + Math.random() / 2) * 250 * 2 ** failures++;
      const floor = Math.max(0, Math.min(30, Number(retryAfter) || 0)) * 1000;
      timer = setTimeout(() => void open(), Math.max(floor, jitter));
    }
    function snapshot(value: unknown) {
      if (
        !value ||
        typeof value !== "object" ||
        !("items" in value) ||
        !Array.isArray(value.items)
      )
        throw Error("Missing snapshot");
      clearTimeout(deadline);
      failures = 0;
      publish("ready", value.items);
    }
    async function open() {
      if (signal.aborted || getCurrentWsId() !== workspace) return;
      // A hanging refresh must not keep the previous editor list visible.
      deadline = setTimeout(() => publish("error"), 400);
      try {
        const response = await workspaceRequest(endpoint, {
          method: "GET",
          headers: { accept: "text/event-stream" },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
        });
        if (!response.ok) {
          if (response.status === 429 || response.status >= 500) {
            interrupted(response.headers.get("retry-after"));
            return;
          }
          publish(
            [401, 403, 404].includes(response.status) ? "denied" : "error",
          );
          return;
        }
        if (
          !response.headers.get("content-type")?.includes("text/event-stream")
        ) {
          snapshot(await response.json());
          return;
        }
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let text = "";
        try {
          while (!signal.aborted) {
            const { value, done } = await reader.read();
            if (done) throw Error("Stream interrupted");
            text += decoder.decode(value, { stream: true });
            if (text.length > 4_000_000) throw Error("Oversized event");
            let boundary;
            while ((boundary = text.indexOf("\n\n")) >= 0) {
              const part = text.slice(0, boundary);
              text = text.slice(boundary + 2);
              if (part.startsWith("event: refresh\n")) {
                if (!signal.aborted) timer = setTimeout(() => void open(), 450);
                return;
              }
              const prefix = "event: snapshot\ndata: ";
              if (part.startsWith(prefix))
                snapshot(JSON.parse(part.slice(prefix.length)));
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      } catch {
        interrupted();
      } finally {
        clearTimeout(deadline);
      }
    }
    void open();
    return () => {
      session.abort();
      clearTimeout(timer);
      clearTimeout(deadline);
    };
  }, [endpoint, revision, workspace]);
  return result?.endpoint === endpoint &&
    result.revision === revision &&
    result.workspace === workspace
    ? result
    : { state: "loading" as const, items: [] };
}
