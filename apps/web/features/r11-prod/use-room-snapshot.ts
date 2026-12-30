"use client";
import { useEffect, useState } from "react";
import { workspaceRequest } from "./workspace-request";
type Snapshot<T> = {
  state: "loading" | "denied" | "error" | "ready";
  items: T[];
};

// Each response contains one authorized snapshot and a refresh notification.
// Never reuse a snapshot after changing room or losing authorization.
export function useRoomSnapshot<T>(endpoint: string, revision: number) {
  const [result, set] = useState<
    Snapshot<T> & { endpoint: string; revision: number }
  >();
  useEffect(() => {
    const session = new AbortController();
    const { signal } = session;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function publish(state: Snapshot<T>["state"], items: T[] = []) {
      if (!signal.aborted) set({ endpoint, revision, state, items });
    }
    function snapshot(value: unknown) {
      if (
        !value ||
        typeof value !== "object" ||
        !("items" in value) ||
        !Array.isArray(value.items)
      )
        throw Error("Missing snapshot");
      publish("ready", value.items);
    }
    async function open() {
      try {
        const response = await workspaceRequest(endpoint, {
          method: "GET",
          headers: { accept: "text/event-stream" },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
        });
        if (!response.ok) {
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
        publish("error");
      }
    }
    void open();
    return () => {
      session.abort();
      clearTimeout(timer);
    };
  }, [endpoint, revision]);
  return result?.endpoint === endpoint && result.revision === revision
    ? result
    : { state: "loading" as const, items: [] };
}
