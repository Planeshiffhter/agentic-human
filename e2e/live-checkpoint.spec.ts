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
    await page.setExtraHTTPHeaders({ "x-workspace-id": workspace.id, "x-csrf-token": csrf });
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
