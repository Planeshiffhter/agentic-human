import { describe, expect, it, vi } from "vitest";
import { runBoardTask } from "./task-worker.mjs";
const task = {
  id: "job",
  version: 1,
  tenantId: "ws",
  payloadJson: { agentPool: "pool", taskTitle: "test" },
};
const options = {
  origin: "https://example.test",
  apiKey: "test-only",
  workerId: "node",
  pool: "pool",
  workspace: "ws",
};
function setup() {
  const calls: { action: string; expectedVersion: number; key: string }[] = [];
  const fetcher = vi.fn(async (_url: URL, init: RequestInit) => {
    if (!init.body) return Response.json({ items: [task], tenantId: "ws" });
    const op = JSON.parse(String(init.body));
    calls.push({
      ...op,
      key: new Headers(init.headers).get("idempotency-key"),
    });
    const lease = { fence: 2, workerId: "node", expiresAt: Date.now() + 30000 };
    const status =
      op.action === "complete"
        ? "completed"
        : op.action === "release"
          ? "queued"
          : "active";
    return Response.json({
      item: {
        ...task,
        version: op.expectedVersion + 1,
        status,
        payloadJson: { ...task.payloadJson, lease },
      },
      leaseToken: "b".repeat(64),
    });
  });
  return { calls, fetcher };
}
describe("daemon worker", () => {
  it("retries with one key, renews and completes at the new version", async () => {
    vi.useFakeTimers();
    try {
      const { calls, fetcher } = setup();
      const actual = fetcher.getMockImplementation()!;
      fetcher
        .mockImplementationOnce(actual)
        .mockImplementationOnce(async (u, init) => {
          await actual(u, init);
          throw Error("lost");
        });
      const handle = vi.fn(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(await runBoardTask({ ...options, fetcher, handle })).toBe(
        "completed",
      );
      expect(handle).toHaveBeenCalledTimes(1);
      expect(handle).toHaveBeenCalledWith(
        expect.objectContaining({ fence: 2, title: "test" }),
      );
      expect(calls.map((x) => [x.action, x.expectedVersion])).toEqual([
        ["claim", 1],
        ["claim", 1],
        ["renew", 2],
        ["complete", 3],
      ]);
      expect(calls[0]!.key).toBe(calls[1]!.key);
    } finally {
      vi.useRealTimers();
    }
  });
  it("releases after handler failure without reporting completion", async () => {
    const { calls, fetcher } = setup();
    await expect(
      runBoardTask({
        ...options,
        fetcher,
        handle: async () => {
          throw Error("failed");
        },
      }),
    ).rejects.toThrow("failed");
    expect(calls.map((x) => x.action)).toEqual(["claim", "release"]);
  });
  it("never runs a conflicting claim or sends credentials to an insecure endpoint", async () => {
    const { fetcher } = setup();
    const handle = vi.fn();
    await expect(
      runBoardTask({
        ...options,
        fetcher,
        handle,
        origin: "http://example.test",
      }),
    ).rejects.toThrow("configuration");
    expect(fetcher).not.toHaveBeenCalled();
    fetcher
      .mockImplementationOnce(fetcher.getMockImplementation()!)
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    expect(await runBoardTask({ ...options, fetcher, handle })).toBe("busy");
    expect(handle).not.toHaveBeenCalled();
  });
});
