// @vitest-environment node
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { BRIDGE_PORT_GLOBAL } from "../../../../../packages/plugin-sdk/protocol";
import { createClient } from "./sdk/client";
import openapi from "../../../../../server/pkg/publicapi/sdkv1/openapi.json";

it("serves the existing plugin client and the generated client from the frozen contract", async () => {
  const received: string[] = [];
  const server = createServer(async (req, res) => {
    const path = req.url?.replace(
      "/v1/issues/MUL-1",
      "/issues/{issue_ref}",
    ) as keyof typeof openapi.paths;
    const method = req.method!.toLowerCase();
    const operation = openapi.paths[path];
    if (!operation || !(method in operation)) {
      res.writeHead(404).end();
      return;
    }
    received.push(method + " " + path);
    let payload = "";
    for await (const chunk of req) payload += chunk;
    const data = payload ? JSON.parse(payload) : {};
    const comment = { id: "c", content: data.content ?? "existing" };
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify(
        path.endsWith("/comments")
          ? method === "post"
            ? comment
            : { comments: [comment] }
          : {
              id: "one",
              title: data.title ?? "legacy",
              revision: 42,
              additive: true,
            },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await fetch("http://127.0.0.1:" + address.port + path, {
      method,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error("Unhandled operation");
    return response.json();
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
        error: "request failed",
      });
    }
  };
  vi.stubGlobal(BRIDGE_PORT_GLOBAL, channel.port1);
  try {
    const { multica } =
      await import("../../../../../packages/plugin-sdk/index");
    const sdk = createClient(send);
    expect(await multica.issue.get("MUL-1")).toEqual(
      await sdk.getIssue("MUL-1"),
    );
    expect(await multica.issue.update({ title: "test" }, "MUL-1")).toEqual(
      await sdk.patchIssue("MUL-1", { title: "test" }),
    );
    expect(await multica.issue.comments("MUL-1")).toEqual(
      (await sdk.listIssueComments("MUL-1")).comments,
    );
    expect(await multica.issue.comment({ body: "note" }, "MUL-1")).toEqual(
      await sdk.createIssueComment("MUL-1", { content: "note" }),
    );
    expect(received).toHaveLength(8);
  } finally {
    channel.port1.close();
    channel.port2.close();
    vi.unstubAllGlobals();
    server.closeAllConnections();
    server.close();
  }
});
