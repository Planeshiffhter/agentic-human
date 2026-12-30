import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Edge history refreshes after writes and membership revocation", async ({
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
    await owner.login("edge-" + id + "@multica.ai", "Owner");
    await other.login("edge-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Workspace edge performance",
      "edge-" + id.slice(0, 10),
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
      await page.goto("/" + ws.slug + "/r11-prod/batch5?feature=R11-F21");
      const region = page.getByRole("region", { name: "Workspace edge performance" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);
    await first.getByLabel("Record name").fill("Navigation");
    await first.getByLabel(/Baseline P95/).fill("120");
    await first.getByLabel(/Optimized P95/).fill("48");
    await first.getByRole("button", { name: /Create R11-F21/ }).click();
    await expect(first.getByText(/60% reduction/)).toBeVisible();
    const second = await open(b, other);
    await expect(second.getByText("Navigation", { exact: true })).toBeVisible();
    await first.getByRole("button", { name: "Disable" }).click();
    await expect(first.getByText(/disabled ·/)).toBeVisible();
    await second.getByRole("button", { name: "Refresh" }).click();
    await expect(second.getByText(/disabled ·/)).toBeVisible();
    await owner.removeMember(membership);
    const response = await b.request.get("/api/v2/r11/edge-perf", {
      headers: { "x-workspace-id": ws.id },
    });
    expect(response.status()).toBe(403);
    expect(await response.text()).not.toContain("Navigation");
    await first.getByRole("button", { name: "Delete" }).click();
    await expect(first.getByText(/No R11-F21 records/)).toBeVisible();
  } finally {
    await Promise.all([a.close(), b.close()]);
    await other.cleanup();
    await owner.cleanup();
  }
});
