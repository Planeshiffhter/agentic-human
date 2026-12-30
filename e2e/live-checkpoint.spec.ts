import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("a signed-in editor saves and replays one live document checkpoint", async ({
  page,
  baseURL,
}) => {
  const client = new TestApiClient();
  const id = randomUUID();
  await client.login("checkpoint-" + id + "@multica.ai", "Checkpoint owner");
  try {
    const workspace = await client.ensureWorkspace(
      "Live checkpoint",
      "sync-" + id.slice(0, 10),
    );
    await client.markUserOnboarded();
    const doc = await client.createDoc(
      "Checkpoint test",
      "Initial shared text",
    );
    const csrf = client.getSessionCsrf();
    if (!csrf) throw new Error("Missing session CSRF proof");
    const token = client.getToken();
    if (!baseURL || !token) throw Error("A browser session is required");
    await page.context().addCookies([
      { name: "multica_csrf_session", value: csrf, url: baseURL },
      { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
      { name: "multica_logged_in", value: "1", url: baseURL },
    ]);
    await page.setExtraHTTPHeaders({
      "x-workspace-id": workspace.id,
      "x-csrf-token": csrf,
    });
    const primary = "/api/v2/r11/sync-hub";
    const alias = "/api/v2/agentic_human/yjs-hocuspocus-shared-crdt-sync-hub";
    const first = await page.goto(primary + "?roomId=" + doc.id);
    expect(first?.status()).toBe(200);
    const save = (path: string) =>
      page.evaluate(
        async ({ path, key, roomId }) => {
          const r = await fetch(path, {
            method: "POST",
            credentials: "same-origin",
            headers: {
              "content-type": "application/json",
              "idempotency-key": key,
            },
            body: JSON.stringify({
              schemaVersion: 1,
              roomId,
              documentTitle: "Checkpoint test",
              nodes: ["sync", "save"],
              edges: [{ from: "sync", to: "save" }],
            }),
          });
          return { status: r.status, data: await r.json() };
        },
        { path, key: id, roomId: doc.id },
      );
    const response = await save(primary);
    expect(response.status, response.data.error?.code).toBe(201);
    const { item } = response.data;
    expect(item.payloadJson.document).toBe("doc:" + doc.id);
    expect(item.payloadJson.stateVectorHex).toMatch(/^[0-9a-f]+$/);
    expect(item.payloadJson.stateSha256).toMatch(/^[0-9a-f]{64}$/);
    const again = await save(alias);
    expect(again.status).toBe(200);
    expect(again.data.item.auditChecksum).toBe(item.auditChecksum);
    const read = () =>
      page.evaluate(
        async (url) => {
          const result = await fetch(url, { cache: "no-store" });
          return { status: result.status, data: await result.json() };
        },
        alias + "?roomId=" + doc.id,
      );
    expect((await read()).data.items).toEqual([
      expect.objectContaining({
        id: item.id,
        auditChecksum: item.auditChecksum,
      }),
    ]);
    await page.context().clearCookies({ name: "multica_auth" });
    const denied = await read();
    expect(denied.status).toBe(401);
    expect(denied.data.items).toBeUndefined();
  } finally {
    await client.cleanup();
  }
});

test("a second editor loses checkpoint history immediately after workspace removal", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error("A frontend is required");
  const owner = new TestApiClient(),
    editor = new TestApiClient(),
    id = randomUUID();
  const first = await browser.newContext({ baseURL }),
    second = await browser.newContext({ baseURL });
  try {
    await owner.login("writer-" + id + "@multica.ai", "Writer");
    await editor.login("reader-" + id + "@multica.ai", "Editor");
    const ws = await owner.ensureWorkspace("Pair", "doc-" + id.slice(0, 10));
    const member = await owner.addMemberByEmail(editor.getEmail());
    const doc = await owner.createDoc("Collaboration", "Shared revision");
    const main = "/api/v2/r11/sync-hub";
    const alias = "/api/v2/agentic_human/yjs-hocuspocus-shared-crdt-sync-hub";
    async function open(
      context: typeof first,
      user: TestApiClient,
      path: string,
    ) {
      const csrf = user.getSessionCsrf(),
        token = user.getToken();
      if (!csrf || !token) throw Error("Authenticated session required");
      await context.addCookies([
        { name: "multica_auth", value: token, httpOnly: true, url: baseURL! },
        { name: "multica_csrf_session", value: csrf, url: baseURL! },
      ]);
      await context.setExtraHTTPHeaders({
        "x-workspace-id": ws.id,
        "x-csrf-token": csrf,
      });
      const page = await context.newPage();
      expect((await page.goto(path + "?roomId=" + doc.id))?.status()).toBe(200);
      return async (save = false) =>
        page.evaluate(
          async ({ path, save, id, roomId }) => {
            const r = await fetch(path + "?roomId=" + roomId, {
              method: save ? "POST" : "GET",
              cache: "no-store",
              headers: {
                "content-type": "application/json",
                "idempotency-key": id,
              },
              body: save
                ? JSON.stringify({
                    schemaVersion: 1,
                    documentTitle: "Collaboration",
                    roomId,
                    nodes: ["sync"],
                    edges: [],
                  })
                : undefined,
            });
            return { status: r.status, data: await r.json() };
          },
          { path, save, id, roomId: doc.id },
        );
    }
    const write = await open(first, owner, main),
      read = await open(second, editor, alias);
    const saved = await write(true);
    expect(saved.status).toBe(201);
    expect((await read()).data.items[0].auditChecksum).toBe(
      saved.data.item.auditChecksum,
    );
    expect((await read(true)).status).toBe(409);
    await owner.removeMember(member);
    for (const denied of [await read(), await read(true)]) {
      expect(denied.status).toBe(403);
      expect(denied.data.items).toBeUndefined();
      expect(denied.data.item).toBeUndefined();
    }
    expect((await write()).data.items).toHaveLength(1);
  } finally {
    await first.close();
    await second.close();
    await editor.cleanup();
    await owner.cleanup();
  }
});
