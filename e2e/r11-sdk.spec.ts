import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("SDK grants respects membership changes and server responses", async ({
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
    await owner.login("sdk-" + id + "@multica.ai", "Owner");
    await other.login("sdk-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "SDK grants",
      "sdk-" + id.slice(0, 10),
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
      await page.goto("/" + ws.slug + "/r11-prod/batch4?feature=R11-F16");
      const region = page.getByRole("region", { name: "SDK grants" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);
    await first.getByLabel("Grant name").fill("release");
    await first.getByLabel("Language").selectOption("go");
    await first.getByRole("button", { name: "Create grant" }).click();
    await expect(first.getByLabel("SDK key")).toHaveAttribute(
      "type",
      "password",
    );
    const key = await first.getByLabel("SDK key").inputValue();
    expect(key.startsWith("r11_v1_") && key.length === 71).toBe(true);
    const grant = await first.getByText("Grant ID").locator("+ dd").innerText();
    const verify = () =>
      a.request.get(
        "/api/v2/r11/sdk-v1?grant=" + grant + "&scope=issues:read",
        { headers: { "x-workspace-id": ws.id, "x-sdk-key": key } },
      );
    expect((await verify()).status()).toBe(200);
    await first.getByRole("button", { name: "Refresh history" }).click();
    await expect(first.getByLabel("SDK key")).toHaveCount(0);
    await first.getByRole("button", { name: "Revoke grant" }).click();
    await expect(first.getByText("revoked")).toBeVisible();
    expect((await verify()).status()).toBe(403);
    const second = await open(b, other);
    await second.getByRole("button", { name: "Refresh history" }).click();
    await expect(
      second.getByRole("button", { name: "Refresh history" }),
    ).toBeEnabled();
    await expect(second.getByRole("alert")).toHaveCount(0);
    await expect(second.getByText("No SDK grants.")).toBeVisible();
    await owner.removeMember(membership);
    const res = await b.request.get("/api/v2/r11/sdk-v1", {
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
