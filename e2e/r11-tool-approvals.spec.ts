import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Tool approvals respects membership changes and server responses", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error("Missing origin");
  const owner = new TestApiClient();
  const other = new TestApiClient();
  const id = randomUUID();
  const a = await browser.newContext({ baseURL });
  const b = await browser.newContext({ baseURL });
  try {
    await owner.login("tool-" + id + "@multica.ai", "Owner");
    await other.login("tool-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Tool approvals",
      "tool-" + id.slice(0, 10),
    );
    const membership = await owner.addMemberByEmail(other.getEmail());
    await owner.markUserOnboarded();
    await other.markUserOnboarded();
    const open = async (ctx: typeof a, user: TestApiClient) => {
      const token = user.getToken();
      if (!token) throw Error("Missing session");
      await ctx.addCookies([
        { name: "multica_auth", value: token, url: baseURL!, httpOnly: true },
        { name: "multica_logged_in", value: "1", url: baseURL! },
      ]);
      const page = await ctx.newPage();
      await page.addInitScript((jwt) => {
        localStorage.setItem("multica_token", jwt);
        localStorage.setItem("multica:chat:isOpen", "false");
      }, token);
      await page.goto("/" + ws.slug + "/r11-prod/batch3?feature=R11-F12");
      const region = page.getByRole("region", { name: "Tool approvals" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);

    const second = await open(b, other);
    await second.getByRole("button", { name: "Refresh history" }).click();
    await expect(
      second.getByRole("button", { name: "Refresh history" }),
    ).toBeEnabled();
    await expect(second.getByRole("alert")).toHaveCount(0);
    await second.getByLabel("Document ID").fill(id);
    await second.getByRole("button", { name: "Request approval" }).click();
    await expect(
      second.getByText(/document.summary · pending_approval/),
    ).toBeVisible();
    await expect(
      second.getByRole("button", { name: "Approve", exact: true }),
    ).toHaveCount(0);
    await first.getByRole("button", { name: "Refresh history" }).click();
    await first.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(first.getByText(/document.summary · approved/)).toBeVisible();
    await second.getByRole("button", { name: "Refresh history" }).click();
    if (process.env.R11_TEST_LOOPBACK === "1" || !process.env.R11_MCP_ORIGIN) {
      await second.getByRole("button", { name: "Run approved tool" }).click();
      if (process.env.R11_TEST_LOOPBACK === "1")
        await expect(second.getByText("Approved local preview")).toBeVisible();
      else
        await expect(second.getByRole("alert")).toHaveText(
          /Service unavailable/,
        );
    }
    await owner.removeMember(membership);
    const res = await b.request.get("/api/v2/r11/mcp-gateway", {
      headers: { "x-workspace-id": ws.id },
    });
    expect(res.status()).toBe(403);
    expect(await res.text()).not.toContain("records");
  } finally {
    await Promise.all([a.close(), b.close()]);
    await other.cleanup();
    await owner.cleanup();
  }
});
