import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Protected inference respects membership changes and server responses", async ({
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
    await owner.login("infer-" + id + "@multica.ai", "Owner");
    await other.login("infer-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Protected inference",
      "infer-" + id.slice(0, 10),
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
      await page.goto("/" + ws.slug + "/r11-prod/batch2?feature=R11-F10");
      const region = page.getByRole("region", { name: "Protected inference" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);
    const box = first.getByLabel("Prompt");
    const send = first.getByRole("button", { name: "Send prompt" });
    await box.fill("Email test@example.test");
    await send.click();
    await expect(first.getByRole("alert")).toContainText("Prompt blocked");
    // Only the disposable local fixture enables a provider here.
    if (process.env.R11_TEST_LOOPBACK === "1") {
      await first.getByLabel("Protected fields").selectOption("redact");
      await send.click();
      await expect(first.getByText("Receipt [REDACTED:EMAIL]")).toBeVisible();
      await first.getByRole("button", { name: "Mark reviewed" }).click();
      await expect(
        first.getByRole("button", { name: "Delete response" }),
      ).toBeVisible();
      await first.getByRole("button", { name: "Delete response" }).click();
      await expect(first.getByText("No visible responses.")).toBeVisible();
    } else if (!process.env.R11_R38_ORIGIN) {
      await box.fill("local diagnostic");
      await send.click();
      await expect(first.getByRole("alert")).toContainText("No confirmation");
    }
    const second = await open(b, other);
    await second.getByRole("button", { name: "Refresh history" }).click();
    await expect(
      second.getByRole("button", { name: "Refresh history" }),
    ).toBeEnabled();
    await expect(second.getByRole("alert")).toHaveCount(0);
    await owner.removeMember(membership);
    const res = await b.request.get("/api/v2/r11/ai-router-dlp", {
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
