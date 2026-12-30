// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { EdgeSummaries, edgePolicy } from "./edge";
import type { PgExecutor } from "../db";

afterEach(() => vi.useRealTimers());

function fixture() {
  const query = vi.fn(async () => ({ rows: [{ samples: 40, p95Ms: 7 }], rowCount: 1 }));
  let snapshot: string | null = null;
  const store = {
    read: vi.fn(async () => snapshot),
    write: vi.fn(async (_key: string, payload: string) => { snapshot = payload; }),
    remove: vi.fn(async () => { snapshot = null; }),
  };
  return { store, query, cache: new EdgeSummaries({ query } as unknown as PgExecutor, store, randomUUID()) };
}

it("only caches a signed workspace aggregate, rejecting foreign, altered and expired summaries", async () => {
  vi.useFakeTimers();
  const { cache, store } = fixture();
  expect(await cache.read("a", "summary")).toMatchObject({ cache: "miss", metrics: { samples: 40, p95Ms: 7 } });
  expect((await cache.read("a", "summary"))?.cache).toBe("hit");
  expect((await cache.read("b", "summary"))?.cache).toBe("miss");
  const original = store.write.mock.calls[1]![1];
  store.read.mockResolvedValueOnce(original.replace("40", "41")).mockResolvedValueOnce(null);
  expect((await cache.read("b", "summary"))?.cache).toBe("miss");
  vi.advanceTimersByTime(5001);
  expect((await cache.read("b", "summary"))?.cache).toBe("miss");
  await cache.invalidate("b");
  expect(store.remove).toHaveBeenCalledWith("r11:{b:f21}:summary:v1");
});

it("bypasses sensitive streams and explicit refreshes, falling back to the database for read failures", async () => {
  const { cache, store, query } = fixture();
  const policy = (headers: Record<string, string>) => edgePolicy(new Request("https://example.test", { headers }));
  expect(await cache.read("a", policy({ accept: "text/event-stream" }))).toBeUndefined();
  expect(query).not.toHaveBeenCalled();
  expect((await cache.read("a", policy({ "cache-control": "private, no-store" })))?.cache).toBe("bypass");
  expect(store.read).not.toHaveBeenCalled();
  store.read.mockRejectedValueOnce(new Error("offline"));
  expect((await cache.read("a", "summary"))?.cache).toBe("fallback");
  store.write.mockRejectedValueOnce(new Error("offline"));
  expect((await cache.read("a", "summary"))?.cache).toBe("fallback");
  store.remove.mockRejectedValueOnce(new Error("offline"));
  await expect(cache.invalidate("a")).rejects.toThrow("offline");
});

it("rechecks after taking the fill lock and reuses the other replica's result", async () => {
  const { cache, store, query } = fixture();
  await cache.read("tenant", "summary");
  query.mockClear();
  store.read.mockResolvedValueOnce(null);
  expect(await cache.read("tenant", "summary")).toMatchObject({ cache: "hit", metrics: { p95Ms: 7 } });
  expect(store.write).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0]).toEqual([expect.stringContaining("pg_advisory_xact_lock"), ["r11:{tenant:f21}:summary:v1"]]);
});

it("falls back only for cache failures and propagates a failed authoritative read", async () => {
  const { cache, store, query } = fixture();
  store.read.mockRejectedValueOnce(new Error("cache unavailable"));
  query.mockRejectedValueOnce(new Error("ledger unavailable"));
  await expect(cache.read("tenant", "summary")).rejects.toThrow("ledger unavailable");
  expect(store.write).not.toHaveBeenCalled();
});
