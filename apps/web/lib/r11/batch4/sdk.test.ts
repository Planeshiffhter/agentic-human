import { expect, it, vi } from "vitest";
import { createClient } from "./sdk/client";
import { buildFrozenSdkGrant, F16CreateSchema } from "./domain";
import manifest from "./sdk/manifest.json";

it("binds a freeze to the generated schema, independent of workspace, grant name or language", () => {
  const data = { scopes: ["issues:read"], grantName: "release" };
  const one = buildFrozenSdkGrant(F16CreateSchema.parse(data));
  const two = buildFrozenSdkGrant(
    F16CreateSchema.parse({
      ...data,
      grantName: "integration",
      sdkLanguage: "go",
    }),
  );
  expect(one.payload.lookupHash).not.toBe(two.payload.lookupHash);
  expect(one.payload.schemaChecksum).toEqual(two.payload.schemaChecksum);
  expect(one.payload.sdkChecksum).toEqual(manifest.clients.typescript);
  expect(two.payload.sdkChecksum).toEqual(manifest.clients.go);
});
it("sends the shared v1 paths and revision headers without exposing plugin extensions", async () => {
  const transport = vi
    .fn()
    .mockResolvedValue({ id: "one", title: "test", future: "field" });
  const client = createClient(transport);
  const issue = await client.getIssue("MUL-1");
  expect(issue.title).toBe("test");
  await client.patchIssue("MUL-1", { title: "test" }, "etag");
  await client.listIssueComments("MUL-1");
  await client.createIssueComment("MUL-1", { content: "note" });
  const task = "7482ec81-27ff-4c66-b929-4584b62cfa03";
  await client.listTaskMessages(task, 12, "thinking=false");
  expect(transport.mock.calls).toEqual([
    ["GET", "/v1/issues/MUL-1"],
    ["PATCH", "/v1/issues/MUL-1", { title: "test" }, { "If-Match": "etag" }],
    ["GET", "/v1/issues/MUL-1/comments"],
    ["POST", "/v1/issues/MUL-1/comments", { content: "note" }],
    [
      "GET",
      "/v1/tasks/" + task + "/messages?since=12&include=thinking%3Dfalse",
    ],
  ]);
  expect(Object.keys(client).sort()).toEqual(
    manifest.operations.map((op) => op.id).sort(),
  );
  await expect(client.getIssue("../other")).rejects.toThrow();
  await expect(client.listTaskMessages(task, -1)).rejects.toThrow();
});
