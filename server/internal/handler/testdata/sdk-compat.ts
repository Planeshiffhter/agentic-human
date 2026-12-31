import assert from "node:assert/strict";
import { BRIDGE_PORT_GLOBAL } from "../../../../packages/plugin-sdk/protocol";
import { createClient } from "../../../../apps/web/lib/r11/batch4/sdk/client";

async function exercise() {
  const [, , origin, id] = process.argv;
  if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !id)
    throw Error("Expected ephemeral Go test server");
  const send = async (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => {
    const res = await fetch(origin + path, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
    });
    if (!res.ok) throw Error(method + " " + path + " returned " + res.status);
    return res.json();
  };
  const channel = new MessageChannel();
  channel.port2.onmessage = async ({ data }) => {
    try {
      channel.port2.postMessage({
        id: data.id,
        ok: true,
        data: await send(data.method, "/v1" + data.path, data.body),
      });
    } catch {
      channel.port2.postMessage({
        id: data.id,
        ok: false,
        status: 400,
        error: "handler rejected request",
      });
    }
  };
  Object.assign(globalThis, { [BRIDGE_PORT_GLOBAL]: channel.port1 });
  try {
    const { multica } = await import("../../../../packages/plugin-sdk/index");
    const client = createClient(send);
    assert.equal((await multica.issue.get(id)).title, "SDK release smoke");
    await multica.issue.update({ title: "updated by existing client" }, id);
    const updated = await client.getIssue(id);
    assert.equal(updated.title, "updated by existing client");
    await client.patchIssue(
      id,
      { title: "updated by generated client" },
      String(updated.revision),
    );
    assert.equal(
      (await multica.issue.get(id)).title,
      "updated by generated client",
    );
    const legacy = await multica.issue.comment({ body: "old API" }, id);
    assert.ok(
      (await client.listIssueComments(id)).comments.some(
        (c) => c.id === legacy.id,
      ),
    );
    const current = await client.createIssueComment(id, { content: "new API" });
    assert.ok(
      (await multica.issue.comments(id)).some((c) => c.id === current.id),
    );
  } finally {
    channel.port1.close();
    channel.port2.close();
  }
}
exercise().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
