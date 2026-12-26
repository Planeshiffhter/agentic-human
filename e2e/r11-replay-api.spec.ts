import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("native Multica sessions use the same verified history on both routes", async ({ request, baseURL }) => {
  const client = new TestApiClient();
  const id = randomUUID();
  await client.login(`audit-${id}@multica.ai`, "Replay verifier");
  const workspace = await client.ensureWorkspace("Replay API", "api-" + id.slice(0, 10));
  if (!baseURL || !client.getToken()) throw new Error("Authenticated workspace required");
  try {
    const headers = {
      cookie: "multica_auth=" + client.getToken(),
      "x-workspace-id": workspace.id,
      origin: baseURL,
      "idempotency-key": id,
    };
    const primary = "/api/v2/r11/execution-replay";
    const alias = "/api/v2/agentic_human/agent-execution-replay-audit-trail";
    const data = { runId: id, stepSummary: "Verified native session", expectedVersion: 0 };
    const denied = await request.post(primary, { headers: { ...headers, origin: "https://other.example" }, data });
    expect(denied.status()).toBe(403);
    const created = await request.post(primary, { headers, data });
    expect(created.status()).toBe(201);
    const receipt = (await created.json()).item;
    const retried = await request.post(alias, { headers, data });
    expect(retried.status()).toBe(200);
    expect((await retried.json()).item).toEqual(receipt);
    const response = await request.get(alias, { headers });
    expect(response.status()).toBe(200);
    expect((await response.json()).items).toEqual([receipt]);
    expect((await request.get(primary, { headers: { ...headers, "x-workspace-id": randomUUID() } })).status()).toBe(403);
  } finally {
    await client.cleanup();
  }
});
