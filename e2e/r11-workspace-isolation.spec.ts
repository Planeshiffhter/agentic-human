import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("a signed-in member loses cached workspace exports on removal", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw Error("Missing frontend");
  const client = new TestApiClient();
  const member = new TestApiClient();
  const id = randomUUID();
  const host = await browser.newContext({ baseURL });
  const guest = await browser.newContext({ baseURL });
  try {
    await client.login("isolation-" + id + "@multica.ai", "Isolate owner");
    await member.login("member-" + id + "@multica.ai", "Isolate reader");
    const ws = await client.ensureWorkspace(
      "Isolates",
      "iso-" + id.slice(0, 10),
    );
    const membership = await client.addMemberByEmail(member.getEmail());
    await client.markUserOnboarded();
    await member.markUserOnboarded();
    const open = async (ctx: typeof host, api: TestApiClient) => {
      const token = api.getToken();
      if (!token) throw Error("Missing session");
      await ctx.addCookies([
        { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
        { name: "multica_logged_in", value: "1", url: baseURL },
      ]);
      const page = await ctx.newPage();
      page.setDefaultTimeout(12_000);
      await page.addInitScript((jwt) => {
        localStorage.setItem("multica_token", jwt);
        localStorage.setItem("multica:chat:isOpen", "false");
      }, token);
      await page.goto("/" + ws.slug + "/r11-prod/batch2?feature=R11-F08");
      const region = page.getByRole("region", {
        name: "Workspace isolates",
        exact: true,
      });
      await expect(region).toBeVisible({ timeout: 20_000 });
      return { page, region };
    };
    const { region } = await open(host, client);
    await region.getByLabel("Isolate name").fill("Sandbox " + id);
    await region.getByRole("button", { name: "Create isolate" }).click();
    await expect(region.getByText("Sandbox " + id)).toBeVisible();
    const reader = await open(guest, member);
    const button = reader.region.getByRole("button", {
      name: "Export manifest",
    });
    await expect(button).toBeEnabled();
    const [exported, download] = await Promise.all([
      reader.page.waitForResponse(
        (r) =>
          r.url().includes("/workspace-isolation?export=") &&
          r.request().method() === "GET",
      ),
      reader.page.waitForEvent("download", { timeout: 10_000 }),
      button.click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^isolation-.*\.json$/);
    expect(exported.status()).toBe(200);
    await client.removeMember(membership);
    // The live dashboard may already have navigated away on the revocation
    // broadcast. Exercise the very same URL with the removed member's cookies.
    const denied = await guest.request.get(exported.url(), {
      headers: { "x-workspace-id": ws.id },
    });
    expect(denied.status()).toBe(403);
    expect(await denied.text()).not.toContain("Sandbox " + id);
    await expect(reader.region.getByText("Sandbox " + id)).toHaveCount(0, {
      timeout: 12_000,
    });
    await region.getByRole("button", { name: "Suspend" }).click();
    await expect(
      region.getByRole("button", { name: "Export manifest" }),
    ).toBeDisabled();
    await region.getByRole("button", { name: "Delete" }).click();
    await expect(
      region.getByText("No isolates in this workspace."),
    ).toBeVisible();
  } finally {
    await host.close();
    await guest.close();
    await member.cleanup();
    await client.cleanup();
  }
});
