import { Client } from "pg";
import { getValidatedDatabaseUrl, requestScope } from "../db";

const rooms = new Map<string, Set<() => void>>();
let pending: Promise<void> | undefined;
let active: Client | undefined;
function listen() {
  if (pending) return pending;
  const db = new Client({ connectionString: getValidatedDatabaseUrl(), connectionTimeoutMillis: 2000 });
  active = db;
  const failed = () => {
    if (active !== db) return;
    active = undefined;
    pending = undefined;
    for (const group of rooms.values()) for (const wake of group) wake();
  };
  db.on("error", failed);
  db.on("end", failed);
  db.on("notification", (msg) => {
    if (msg.channel !== "r11_rooms" || !msg.payload) return;
    for (const wake of rooms.get(msg.payload) ?? []) wake();
  });
  pending = db
    .connect()
    .then(async () => {
      await db.query("LISTEN r11_rooms");
    })
    .catch((err) => {
      failed();
      void db.end().catch(() => {});
      throw err;
    });
  return pending;
}

// Subscribe before taking the snapshot. A commit wakes authorized readers;
// subsequent data requires a new request with fresh authorization and RLS.
export async function roomStream(channel: string, signal: AbortSignal, snapshot: () => Promise<unknown>) {
  const group = rooms.get(channel) ?? new Set<() => void>();
  rooms.set(channel, group);
  let changed = false;
  let close: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  function wake() {
    changed = true;
    close?.();
  }
  group.add(wake);
  function dispose() {
    if (closed) return;
    closed = true;
    close = undefined;
    clearTimeout(timer);
    signal.removeEventListener("abort", wake);
    group.delete(wake);
    if (!group.size) rooms.delete(channel);
    if (!rooms.size && active) {
      const db = active;
      active = undefined;
      pending = undefined;
      void db.end().catch(() => {});
    }
  }
  try {
    await requestScope.exit(listen);
    const items = await snapshot();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("event: snapshot\ndata: " + JSON.stringify({ items }) + "\n\n"));
        close = () => {
          dispose();
          if (!signal.aborted) controller.enqueue(encoder.encode("event: refresh\ndata: {}\n\n"));
          controller.close();
        };
        signal.addEventListener("abort", wake, { once: true });
        if (changed || signal.aborted) close();
        else timer = setTimeout(wake, 15000);
      },
      cancel: dispose,
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      },
    });
  } catch (e) {
    dispose();
    throw e;
  }
}
