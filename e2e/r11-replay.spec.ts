import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("workspace audit receipts survive reload and reject a lost session", async ({ page, baseURL }, testInfo) => {
  const api = new TestApiClient();
  const id = randomUUID();
  await api.login(`e2e-${id}@multica.ai`, "Audit owner");
  const workspace = await api.ensureWorkspace("Audit workspace", "audit-" + id.slice(0, 12));
  await api.markUserOnboarded();
  const token = api.getToken();
  if (!baseURL || !token) throw new Error("Authenticated workspace required");
  const signIn = async () => page.context().addCookies([
    { name: "multica_auth", value: token, httpOnly: true, url: baseURL },
    { name: "multica_logged_in", value: "1", url: baseURL },
  ]);
  try {
    await signIn();
    await page.addInitScript((jwt) => {
      localStorage.setItem("multica_token", jwt);
      localStorage.setItem("multica:chat:isOpen", "false");
    }, token);
    await page.goto(`/${workspace.slug}/r11-prod`);
    const feature = page.locator("article").filter({ hasText: "R11-F04" });
    await feature.getByRole("link").click();
    const history = page.getByRole("region", { name: "Execution history" });
    await expect(history.getByText("No execution events yet.")).toBeVisible();
    await history.getByLabel("Run ID").fill(id);
    await history.getByLabel("Annotation").fill("Investigated the failed step");
    await history.getByRole("button", { name: "Append annotation" }).click();
    await expect(history.getByText("Annotation recorded.")).toBeVisible();
    await page.reload();
    await expect(history.getByText("Investigated the failed step")).toBeVisible();
    await history.getByText("Verify receipt").click();
    await expect(history.getByText("Previous GENESIS")).toBeVisible();
    await expect(history.getByText(/^SHA-256 [a-f0-9]{64}$/)).toBeVisible();
    await testInfo.attach("execution-history", { body: await page.screenshot(), contentType: "image/png" });

    await page.context().clearCookies({ name: "multica_auth" });
    await history.getByRole("button", { name: "Refresh history" }).click();
    await expect(history.getByRole("alert")).toContainText("operator access");
    await expect(history.getByText("Investigated the failed step")).toHaveCount(0);
    await signIn();
    await history.getByRole("button", { name: "Retry" }).click();
    await expect(history.getByText("Investigated the failed step")).toBeVisible();
  } finally {
    await api.cleanup();
  }
});
