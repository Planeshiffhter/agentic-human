import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Private vault respects membership changes and server responses", async ({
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
    await owner.login("vault-" + id + "@multica.ai", "Owner");
    await other.login("vault-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Private vault",
      "vault-" + id.slice(0, 10),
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
      await page.goto("/" + ws.slug + "/r11-prod/batch4?feature=R11-F18");
      const region = page.getByRole("region", { name: "Private vault" });
      await expect(region).toBeVisible({ timeout: 20000 });
      return region;
    };
    const first = await open(a, owner);
    await first.getByLabel("Secret", { exact: true }).fill("private note");
    const generate = async () => {
      await first.getByRole("button", { name: "Generate new key" }).click();
      const key = await first.getByLabel("New recovery key").inputValue();
      await first.getByLabel("I saved the new key").check();
      return key;
    };
    const firstKey = await generate();
    await first.getByRole("button", { name: "Seal value" }).click();
    const fixture =
      process.env.R11_TEST_LOOPBACK === "1" &&
      process.env.R11_R08_ORIGIN?.startsWith("http://127.0.0.1:");
    if (fixture) {
      await expect(first.getByText("sealed")).toBeVisible();
      const enter = async (key: string) =>
        first.getByLabel("Current recovery key").fill(key);
      await enter(firstKey);
      const next = await generate();
      await first.getByRole("button", { name: "Rotate key" }).click();
      await expect(first.getByText("rotated")).toBeVisible();
      await enter(firstKey);
      await first.getByText("Decrypt locally").click();
      await expect(first.getByRole("alert")).toContainText("Check the key");
      await enter(next);
      await first.getByText("Decrypt locally").click();
      await expect(first.getByText("private note")).toBeVisible();
      await first.getByText("Revoke object").click();
      await expect(first.getByText("revoked")).toBeVisible();
      await expect(first.getByText("private note")).toHaveCount(0);
    } else {
      await expect(first.getByRole("alert")).toContainText("Vault unavailable");
    }
    const second = await open(b, other);
    await second.getByRole("button", { name: "Refresh history" }).click();
    await expect(
      second.getByRole("button", { name: "Refresh history" }),
    ).toBeEnabled();
    if (fixture)
      await expect(second.getByText("No vault objects.")).toBeVisible();
    else
      await expect(second.getByRole("alert")).toContainText(
        "Vault unavailable",
      );
    await owner.removeMember(membership);
    const res = await b.request.get("/api/v2/r11/e2ee-vault", {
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
