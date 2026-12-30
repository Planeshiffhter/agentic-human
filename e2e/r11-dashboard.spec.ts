import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("only an administrator can export the dashboard and revoked sessions stop reading", async ({ browser, baseURL }) => {
  if (!baseURL) throw Error("Missing origin");
  const owner = new TestApiClient();
  const member = new TestApiClient();
  const id = randomUUID();
  const a = await browser.newContext({ baseURL });
  const b = await browser.newContext({ baseURL });
  try {
    await owner.login("bi-owner-" + id + "@multica.ai", "Owner");
    await member.login("bi-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace("Usage", "bi-" + id.slice(0, 10));
    const membership = await owner.addMemberByEmail(member.getEmail());
    await owner.markUserOnboarded();
    await member.markUserOnboarded();
    const open = async (ctx: typeof a, user: TestApiClient) => {
      const token = user.getToken();
      if (!token) throw Error("Missing session");
      await ctx.addCookies([
        { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
        { name: "multica_logged_in", value: "1", url: baseURL },
      ]);
      const page = await ctx.newPage();
      await page.addInitScript(jwt => {
        localStorage.setItem("multica_token", jwt);
        localStorage.setItem("multica:chat:isOpen", "false");
      }, token);
      await page.goto("/" + ws.slug + "/r11-prod/batch5?feature=R11-F23");
      const panel = page.getByRole("region", { name: "Workspace usage" });
      await expect(panel).toBeVisible({ timeout: 15000 });
      return { page, panel };
    };
    const first = await open(a, owner);
    await first.panel.getByText("Open as administrator").click();
    await expect(first.panel.getByRole("table")).toBeVisible();
    const download = first.page.waitForEvent("download");
    await first.panel.getByText("Export JSON").click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("workspace-usage.json");
    const bytes = await file.createReadStream();
    let raw = "";
    for await (const part of bytes) raw += part.toString();
    expect(JSON.parse(raw).tenantId).toBe(ws.id);
    expect(raw).not.toContain("embedToken");
    await first.panel.getByText("Revoke session").click();
    await expect(first.panel.getByText("Open dashboard")).toBeVisible();

    const second = await open(b, member);
    await second.panel.getByText("Open as administrator").click();
    await expect(second.panel.getByRole("alert")).toContainText("denied");
    await second.panel.getByText("Open dashboard").click();
    await expect(second.panel.getByRole("table")).toBeVisible();
    await expect(second.panel.getByText("Export JSON")).toHaveCount(0);
    await owner.removeMember(membership);
    const response = await b.request.get("/api/v2/agentic_human/r37-embedded-analytics-executive-dashboards", {
      headers: { "x-workspace-id": ws.id },
    });
    expect(response.status()).toBe(403);
    expect(await response.text()).not.toContain("metrics");
  } finally {
    await Promise.all([a.close(), b.close()]);
    await member.cleanup();
    await owner.cleanup();
  }
});
