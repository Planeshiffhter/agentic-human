import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Hybrid issue search respects membership changes and server responses", async ({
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
    await owner.login("search-" + id + "@multica.ai", "Owner");
    await other.login("search-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Hybrid issue search",
      "search-" + id.slice(0, 10),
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
      await page.goto("/" + ws.slug + "/r11-prod/batch3?feature=R11-F14");
      const region = page.getByRole("region", { name: "Hybrid issue search" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);
    if (process.env.R11_TEST_LOOPBACK === "1")
      await owner.createIssue("Camera focus regression");
    if (process.env.R11_TEST_LOOPBACK === "1" || !process.env.R11_R24_ORIGIN) {
      await first.getByLabel("Search issues").fill("Camera focus");
      await first.getByRole("button", { name: "Search", exact: true }).click();
      if (process.env.R11_TEST_LOOPBACK === "1") {
        await expect(first.getByText("Camera focus regression")).toBeVisible();
        await first
          .getByRole("button", { name: "Remove from history" })
          .click();
        await expect(first.getByText("Removed from history.")).toBeVisible();
      } else
        await expect(first.getByRole("alert")).toHaveText(
          /Service unavailable/,
        );
    }
    const second = await open(b, other);
    await second.getByRole("button", { name: "Refresh history" }).click();
    await expect(
      second.getByRole("button", { name: "Refresh history" }),
    ).toBeEnabled();
    await expect(second.getByRole("alert")).toHaveCount(0);
    await owner.removeMember(membership);
    const res = await b.request.get("/api/v2/r11/hybrid-search", {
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
