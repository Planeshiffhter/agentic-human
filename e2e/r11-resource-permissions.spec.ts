import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("resource decisions are scoped to the signed-in principal and rechecked on removal", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error("Missing origin");
  const owner = new TestApiClient();
  const member = new TestApiClient();
  const id = randomUUID();
  const host = await browser.newContext({ baseURL });
  const other = await browser.newContext({ baseURL });
  try {
    await owner.login("access-owner-" + id + "@multica.ai", "Owner");
    await member.login("access-member-" + id + "@multica.ai", "Reader");
    const ws = await owner.ensureWorkspace(
      "Permissions",
      "auth-" + id.slice(0, 10),
    );
    const membership = await owner.addMemberByEmail(member.getEmail());
    await owner.markUserOnboarded();
    await member.markUserOnboarded();
    async function open(context: typeof host, api: TestApiClient) {
      const token = api.getToken();
      if (!token) throw Error("Missing session");
      await context.addCookies([
        { name: "multica_auth", value: token, url: baseURL!, httpOnly: true },
        { name: "multica_logged_in", value: "1", url: baseURL! },
      ]);
      const page = await context.newPage();
      await page.addInitScript((jwt) => {
        localStorage.setItem("multica_token", jwt);
        localStorage.setItem("multica:chat:isOpen", "false");
      }, token);
      await page.goto("/" + ws.slug + "/r11-prod/batch2?feature=R11-F09");
      const region = page.getByRole("region", { name: "Resource permissions" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    }
    const first = await open(host, owner);
    const button = first.getByRole("button", { name: "Verify edit access" });
    await button.click();
    if (
      !process.env.R11_R22_ORIGIN &&
      process.env.R11_R22_MODE !== "standalone"
    ) {
      await expect(first.getByRole("alert")).toContainText(
        "Authorization unavailable",
      );
      await expect(first.getByText(/revision/)).toHaveCount(0);
    } else {
      await expect(
        first.getByText(/workspace:self · revision 1/),
      ).toBeVisible();
      await first.getByRole("button", { name: "Recheck" }).click();
      await expect(
        first.getByText(/workspace:self · revision 2/),
      ).toBeVisible();
    }
    const second = await open(other, member);
    const refresh = second.getByRole("button", { name: "Refresh history" });
    await refresh.click();
    if (
      !process.env.R11_R22_ORIGIN &&
      process.env.R11_R22_MODE !== "standalone"
    )
      await expect(second.getByRole("alert")).toContainText(
        "Authorization unavailable",
      );
    else
      await expect(
        second.getByText("No receipts for this resource."),
      ).toBeVisible();
    await owner.removeMember(membership);
    const denied = await other.request.get("/api/v2/r11/rebac-isolation?object=workspace:self", {
      headers: { "x-workspace-id": ws.id },
    });
    expect(denied.status()).toBe(403);
    expect(await denied.text()).not.toContain("outboxEventId");
    await expect(second.getByText(/revision/)).toHaveCount(0);
  } finally {
    await Promise.all([host.close(), other.close()]);
    await member.cleanup();
    await owner.cleanup();
  }
});
