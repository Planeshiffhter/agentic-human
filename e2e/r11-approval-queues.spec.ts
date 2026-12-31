import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("a signed-in administrator reviews a scoped policy once across both route names", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Frontend required");
  const client = new TestApiClient();
  const key = randomUUID();
  try {
    await client.login("review-" + key + "@multica.ai", "Review");
    const workspace = await client.ensureWorkspace(
      "Queue",
      "queue-" + key.slice(0, 10),
    );
    const token = client.getToken();
    if (!token) throw new Error("Login failed");
    await page
      .context()
      .addCookies([
        { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
      ]);
    await page.setExtraHTTPHeaders({ "x-workspace-id": workspace.id });
    const main = "/api/v2/r11/approval-queues";
    const alias = "/api/v2/agentic_human/scoped-tool-approval-queues";
    expect((await page.goto(main))?.status()).toBe(200);
    const call = (
      path: string,
      method: string,
      body?: object,
      tenant?: string,
    ) =>
      page.evaluate(
        async (args) => {
          const res = await fetch(args.path, {
            method: args.method,
            headers: {
              "content-type": "application/json",
              "idempotency-key": args.key,
              ...(args.tenant ? { "x-workspace-id": args.tenant } : {}),
            },
            body: args.body && JSON.stringify(args.body),
          });
          return { status: res.status, data: await res.json() };
        },
        { path, method, body, key, tenant },
      );
    const input = {
      schemaVersion: 1,
      toolName: "inspect",
      requestedScope: "repo:read",
      rationale: "Review the diff",
      policyNodes: ["auth", "allow"],
      policyEdges: [{ from: "auth", to: "allow" }],
      decision: "pending",
    };
    const created = await call(main, "POST", input);
    expect(created.status, created.data.error?.code).toBe(201);
    const { id, version } = created.data.item;
    const retry = await call(alias, "POST", input);
    expect(retry.status).toBe(200);
    expect(retry.data.item.id).toBe(id);
    expect(
      (await call(alias, "POST", { ...input, requestedScope: "repo:write" }))
        .status,
    ).toBe(409);
    const approve = { id, expectedVersion: version, status: "approved" };
    expect(
      (
        await call(main, "PATCH", {
          ...approve,
          payloadPatch: { requestedScope: "repo:write" },
        })
      ).status,
    ).toBe(409);
    expect((await call(alias, "PATCH", approve)).status).toBe(200);
    expect(
      (
        await call(main, "PATCH", {
          ...approve,
          expectedVersion: version + 1,
          status: "rejected",
        })
      ).status,
    ).toBe(409);
    expect((await call(alias, "GET")).data.items).toEqual([
      expect.objectContaining({ id, status: "approved" }),
    ]);
    await page.setExtraHTTPHeaders({});
    const other = await call(main, "GET", undefined, randomUUID());
    expect(other.status).toBe(403);
    expect(other.data.items).toBeUndefined();
    await page.context().clearCookies({ name: "multica_auth" });
    expect((await call(alias, "GET", undefined, workspace.id)).status).toBe(
      401,
    );
  } finally {
    await client.cleanup();
  }
});
