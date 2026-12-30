import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("live document presence removes only the editor who left and rechecks access", async ({
  browser,
  baseURL,
}) => {
  const client = new TestApiClient(),
    id = randomUUID();
  if (!baseURL) throw Error("Missing frontend");
  await client.login("presence-" + id + "@multica.ai", "Editor");
  const first = await browser.newContext({ baseURL }),
    second = await browser.newContext({ baseURL });
  try {
    const ws = await client.ensureWorkspace(
      "Presence",
      "room-" + id.slice(0, 10),
    );
    const doc = await client.createDoc("Shared", "Hello world");
    const token = client.getToken(),
      csrf = client.getSessionCsrf();
    if (!token || !csrf) throw Error("Missing browser credentials");
    const roomId = "doc-" + doc.id;
    const url = "/api/v2/r11/co-editing-presence";
    const alias = "/api/v2/agentic_human/live-human-agent-co-editing-presence";
    for (const session of [first, second]) {
      await session.addCookies([
        { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
        { name: "multica_csrf_session", value: csrf, url: baseURL },
      ]);
      await session.setExtraHTTPHeaders({
        "x-workspace-id": ws.id,
        "x-csrf-token": csrf,
      });
    }
    const one = await first.newPage(),
      two = await second.newPage();
    for (const tab of [one, two]) {
      const response = await tab.goto(url + "?roomId=" + roomId);
      expect(response?.status()).toBe(200);
    }
    const send = (sessionId: string, leave = false) =>
      (sessionId === "one" ? one : two).evaluate(
        async ({ roomId, path, sessionId, leave }) => {
          const tick = leave ? 2 : 1;
          const body = leave
            ? { sessionId, roomId, tick }
            : {
                sessionId,
                roomId,
                tick,
                schemaVersion: 1,
                cursorOffset: 5,
                vectorClock: { [sessionId]: 1 },
              };
          const res = await fetch(path, {
            method: leave ? "DELETE" : "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": sessionId + "-" + tick,
            },
            body: JSON.stringify(body),
          });
          return res.status;
        },
        { roomId, path: sessionId === "one" ? url : alias, sessionId, leave },
      );
    expect(await send("one")).toBe(201);
    expect(await send("two")).toBe(201);
    const get = () =>
      two.evaluate(
        async (path) => {
          const r = await fetch(path, { cache: "no-store" });
          return { status: r.status, body: await r.json() };
        },
        alias + "?roomId=" + roomId,
      );
    expect((await get()).body.items).toHaveLength(2);
    expect(await send("one", true)).toBe(200);
    expect((await get()).body.items).toEqual([
      expect.objectContaining({ sessionId: "two", cursorOffset: 5 }),
    ]);
    await second.clearCookies({ name: "multica_auth" });
    const denied = await get();
    expect(denied.status).toBe(401);
    expect(denied.body.items).toBeUndefined();
  } finally {
    await first.close();
    await second.close();
    await client.cleanup();
  }
});

test("a task and its sponsor have distinct cursors and a terminal task cannot post", async ({
  page,
  baseURL,
}) => {
  const client = new TestApiClient();
  const email = "presence-agent-" + randomUUID() + "@multica.ai";
  if (!baseURL || !process.env.DATABASE_URL)
    throw Error("Run against an isolated workspace with PostgreSQL");
  const db = new pg.Client(process.env.DATABASE_URL);
  await db.connect();
  const task = randomUUID(),
    agent = randomUUID();
  let runtime: string | undefined;
  try {
    await client.login(email, "Document author");
    const ws = await client.ensureWorkspace(
      "Agent presence",
      "actor-" + randomUUID().slice(0, 10),
    );
    const doc = await client.createDoc("Pair edit", "Working");
    const issue = await client.createIssue("Discuss changes");
    runtime = await client.seedRuntime("Presence fixture");
    const { rows } = await db.query(
      `INSERT INTO agent (id, workspace_id, name, description, runtime_mode, runtime_config,
      runtime_id, visibility, max_concurrent_tasks, owner_id, instructions, custom_env, custom_args)
      SELECT $1,$2,'Fixture cursor','','local','{}',$3,'private',1,id,'','{}','[]' FROM "user" WHERE email=$4
      RETURNING owner_id`,
      [agent, ws.id, runtime, email],
    );
    await db.query(
      "INSERT INTO agent_task_queue (id,agent_id,runtime_id,issue_id,status,started_at) VALUES ($1,$2,$3,$4,'running',now())",
      [task, agent, runtime, issue.id],
    );
    const credential = "mat_" + randomBytes(20).toString("hex");
    await db.query(
      `INSERT INTO task_token (token_hash,task_id,agent_id,workspace_id,user_id,expires_at)
       VALUES ($1,$2,$3,$4,$5,now()+interval '3 minutes')`,
      [
        createHash("sha256").update(credential).digest("hex"),
        task,
        agent,
        ws.id,
        rows[0].owner_id,
      ],
    );
    const token = client.getToken(),
      csrf = client.getSessionCsrf();
    if (!token || !csrf) throw Error("Missing browser credentials");
    await page.context().addCookies([
      { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
      { name: "multica_csrf_session", value: csrf, url: baseURL },
    ]);
    await page.setExtraHTTPHeaders({
      "x-csrf-token": csrf,
      "x-workspace-id": ws.id,
    });
    const roomId = "doc-" + doc.id;
    const endpoint = "/api/v2/r11/co-editing-presence?roomId=" + roomId;
    const alias =
      "/api/v2/agentic_human/live-human-agent-co-editing-presence?roomId=" +
      roomId;
    const human = {
      schemaVersion: 1,
      roomId,
      sessionId: "editor",
      tick: 1,
      cursorOffset: 2,
      vectorClock: { editor: 1 },
    };
    expect((await page.goto(endpoint))?.status()).toBe(200);
    expect(
      await page.evaluate(
        async ({ endpoint, human }) =>
          (
            await fetch(endpoint, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "idempotency-key": "editor-1",
              },
              body: JSON.stringify(human),
            })
          ).status,
        { endpoint, human },
      ),
    ).toBe(201);
    const send = (tick: number, workspace = ws.id) =>
      fetch(new URL(alias, baseURL), {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: "Bearer " + credential,
          "x-workspace-id": workspace,
          "idempotency-key": "writer-" + tick,
          "x-agent-id": randomUUID(),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...human,
          sessionId: "writer",
          tick,
          cursorOffset: 5,
          vectorClock: { writer: tick },
        }),
      });
    expect((await send(1, randomUUID())).status).toBe(403);
    expect((await send(1)).status).toBe(201);
    expect((await send(1)).status).toBe(200);
    const read = () =>
      page.evaluate(
        async (path) => (await fetch(path, { cache: "no-store" })).json(),
        endpoint,
      );
    const projection = await read();
    expect(projection.items).toHaveLength(2);
    expect(projection.items).toContainEqual(
      expect.objectContaining({
        actorId: "agent/" + agent,
        actorType: "agent",
        cursorOffset: 5,
      }),
    );
    expect(projection.items).toContainEqual(
      expect.objectContaining({ sessionId: "editor", cursorOffset: 2 }),
    );
    expect(JSON.stringify(projection).includes(credential)).toBe(false);
    await db.query(
      "UPDATE agent_task_queue SET status='completed',completed_at=now() WHERE id=$1",
      [task],
    );
    expect((await send(2)).status).toBe(401);
    expect((await read()).items).toContainEqual(
      expect.objectContaining({ sessionId: "editor" }),
    );
  } finally {
    try {
      await db.query("DELETE FROM agent_task_queue WHERE id=$1", [task]);
      await db.query("DELETE FROM agent WHERE id=$1", [agent]);
      if (runtime)
        await db.query("DELETE FROM agent_runtime WHERE id=$1", [runtime]);
    } finally {
      await db.end();
      await client.cleanup();
    }
  }
});
