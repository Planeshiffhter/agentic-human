import { createHash, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("members restore verified build artifacts and lose access with the session", async ({ page, browser, baseURL }, testInfo) => {
  const api = new TestApiClient();
  const id = randomUUID();
  await api.login(`e2e-${id}@multica.ai`, "Cache owner");
  const workspace = await api.ensureWorkspace("Cache workspace", "cache-" + id.slice(0, 12));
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
    const feature = page.locator("article").filter({ hasText: "R11-F48" });
    await feature.getByRole("link").click();
    const panel = page.getByRole("region", { name: "Build artifacts" });
    await expect(panel.getByText("No artifacts yet.")).toBeVisible();
    const bytes = Buffer.from("compiled output " + id);
    const hash = createHash("sha256").update(bytes).digest("hex");
    await panel.getByLabel("Version").fill("10.28.2");
    await panel.getByLabel("Target").fill("linux-arm64");
    await panel.getByLabel("Input SHA-256").fill("a".repeat(64));
    await panel.getByLabel(/Artifact \(/).setInputFiles({
      name: "build.bin", mimeType: "application/octet-stream", buffer: bytes,
    });
    await panel.getByRole("button", { name: "Verify and upload" }).click();
    await expect(panel.getByText("SHA-256 " + hash)).toBeVisible();
    await page.reload();
    await expect(panel.getByText("SHA-256 " + hash)).toBeVisible();
    const download = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Verify and download" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(hash + ".bin");
    const chunks: Buffer[] = [];
    for await (const chunk of await file.createReadStream()) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
    await testInfo.attach("build-cache", { body: await page.screenshot(), contentType: "image/png" });
    const other = await browser.newContext({ storageState: await page.context().storageState() });
    try {
      const second = await other.newPage();
      await second.goto(page.url());
      const peer = second.getByRole("region", { name: "Build artifacts" });
      await expect(peer.getByText("SHA-256 " + hash)).toBeVisible();
      await other.clearCookies({ name: "multica_auth" });
      await peer.getByRole("button", { name: "Refresh cache" }).click();
      await expect(peer.getByRole("alert")).toContainText("Access denied");
      await expect(peer.getByText("SHA-256 " + hash)).toHaveCount(0);
      await other.addCookies([{ name: "multica_auth", value: token, httpOnly: true, url: baseURL }]);
      await peer.getByRole("button", { name: "Retry" }).click();
      await expect(peer.getByText("SHA-256 " + hash)).toBeVisible();
    } finally {
      await other.close();
    }
    await panel.getByRole("button", { name: "Invalidate" }).click();
    await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Verify and download" })).toBeDisabled();
    await panel.getByRole("button", { name: "Restore" }).click();
    await expect(panel.getByRole("button", { name: "Verify and download" })).toBeEnabled();
    page.once("dialog", d => d.accept());
    await panel.getByRole("button", { name: "Remove" }).click();
    await expect(panel.getByText("No artifacts yet.")).toBeVisible();
  } finally {
    await api.cleanup();
  }
});
