import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Workspace billing gives non-billable estimates only to administrators", async ({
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
    await owner.login("billing-" + id + "@multica.ai", "Owner");
    await other.login("billing-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Workspace billing",
      "billing-" + id.slice(0, 10),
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
      await page.goto("/" + ws.slug + "/r11-prod/batch4?feature=R11-F20");
      const region = page.getByRole("region", { name: "Workspace billing" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);
    await expect(first.getByText("No invoices available.")).toBeVisible();
    await first.getByLabel("Plan").selectOption("pro");
    await first.getByLabel("Billing month").fill("2026-12");
    await first.getByLabel("Usage units").fill("120000");
    await first.getByRole("button", { name: "Estimate overage" }).click();
    await expect(first.getByRole("status")).toContainText("USD 50.00");
    await first.getByRole("button", { name: "Refresh billing" }).click();
    await expect(first.getByText(/Estimate only/)).toHaveCount(0);
    const second = await open(b, other);
    await expect(second.getByRole("alert")).toContainText("administrator access");
    await owner.removeMember(membership);
    const response = await b.request.get("/api/v2/r11/billing-metering", {
      headers: { "x-workspace-id": ws.id },
    });
    expect(response.status()).toBe(403);
    expect(await response.text()).not.toContain("invoices");
  } finally {
    await Promise.all([a.close(), b.close()]);
    await other.cleanup();
    await owner.cleanup();
  }
});
