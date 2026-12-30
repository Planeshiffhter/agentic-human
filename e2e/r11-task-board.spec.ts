import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("two signed-in task board sessions see one fenced lease and one completion", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error("Missing frontend");
  const client = new TestApiClient();
  const unique = randomUUID();
  const first = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL });
  try {
    await client.login("board-" + unique + "@multica.ai", "Task owner");
    const ws = await client.ensureWorkspace(
      "Board",
      "board-" + unique.slice(0, 10),
    );
    const token = client.getToken();
    if (!token) throw Error("Login required");
    const main = "/api/v2/r11/task-board";
    const alias = "/api/v2/agentic_human/multi-agent-daemon-task-board";
    const clients = [];
    for (const context of [first, second]) {
      await context.addCookies([
        { name: "multica_auth", value: token, httpOnly: true, url: baseURL },
      ]);
      await context.setExtraHTTPHeaders({ "x-workspace-id": ws.id });
      const page = await context.newPage();
      expect((await page.goto(main))?.status()).toBe(200);
      clients.push(page);
    }
    const call = (index: 0 | 1, method: string, key: string, body?: object) =>
      clients[index]!.evaluate(
        async (args) => {
          const res = await fetch(args.path, {
            method: args.method,
            headers: {
              "content-type": "application/json",
              "idempotency-key": args.key,
            },
            body: args.body ? JSON.stringify(args.body) : undefined,
            cache: "no-store",
          });
          return { status: res.status, data: await res.json() };
        },
        { method, key, body, path: index ? alias : main },
      );
    const job = {
      schemaVersion: 1,
      taskTitle: "Review a change",
      agentPool: "ci",
      maxConcurrency: 1,
      estimatedUnits: 7,
    };
    const queued = await call(0, "POST", unique, job);
    expect(queued.status, queued.data.error?.code).toBe(201);
    const id = queued.data.item.id;
    const replay = await call(1, "POST", unique, job);
    expect(replay.status).toBe(200);
    expect(replay.data.item.id).toBe(id);
    const take = {
      schemaVersion: 1,
      action: "claim",
      expectedVersion: 1,
      workerId: "alpha",
      id,
    };
    const held = await call(0, "PATCH", "take", take);
    expect(held.status).toBe(200);
    const { leaseToken } = held.data;
    expect(typeof leaseToken).toBe("string");
    expect(
      (await call(1, "PATCH", "race", { ...take, workerId: "beta" })).status,
    ).toBe(409);
    const view = await call(1, "GET", "read");
    expect(view.data.items).toHaveLength(1);
    expect(JSON.stringify(view.data)).not.toContain(leaseToken);
    const renew = { ...take, action: "renew", expectedVersion: 2, leaseToken };
    expect(
      (await call(1, "PATCH", "spoof", { ...renew, workerId: "beta" })).status,
    ).toBe(403);
    expect((await call(0, "PATCH", "renew", renew)).status).toBe(200);
    const finish = { ...renew, action: "complete", expectedVersion: 3 };
    expect((await call(0, "PATCH", "finish", finish)).status).toBe(200);
    expect(
      (await call(0, "PATCH", "finish", finish)).data.idempotentReplay,
    ).toBe(true);
    expect((await call(1, "GET", "read")).data.items).toEqual([
      expect.objectContaining({ id, status: "completed" }),
    ]);
    await second.clearCookies();
    expect((await call(1, "GET", "read")).status).toBe(401);
  } finally {
    await first.close();
    await second.close();
    await client.cleanup();
  }
});
