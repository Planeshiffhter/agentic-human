import { expect, test } from "@playwright/test";
import { loginAsDefault } from "./helpers";

test("the workspace catalog reflects installed routes and recovers after losing the health probe", async ({ page }, testInfo) => {
  const slug = await loginAsDefault(page);
  const health = page.waitForResponse((response) => response.url().endsWith("/api/v2/r11/health"));
  await page.goto(`/${slug}/r11-prod`, { waitUntil: "domcontentloaded" });
  const probe = await health;
  expect(probe.status()).toBe(200);
  const { installedIds } = await probe.json();
  const badge = page.getByTestId("r11-overview-health-badge");
  await expect(badge).toContainText("Healthy");
  const catalog = page.locator("section").filter({ has: badge }).last();
  await expect(catalog.locator("article")).toHaveCount(80);
  await expect(catalog.getByRole("link", { name: /Open Batch/ })).toHaveCount(installedIds.length);
  await expect(catalog.getByText("Not installed", { exact: true })).toHaveCount(80 - installedIds.length);
  await testInfo.attach("workspace-catalog", { body: await page.screenshot(), contentType: "image/png" });
  await catalog.getByRole("searchbox").fill("R11-F76");
  await expect(catalog.locator("article")).toHaveCount(1);
  await expect(catalog.locator("article")).toContainText("R11-F76");
  const recheck = catalog.getByRole("button", { name: "Re-check Health" });
  await page.route("**/api/v2/r11/health", (route) => route.abort(), { times: 1 });
  await recheck.click();
  await expect(badge).toContainText("Degraded");
  await expect(catalog.getByRole("link", { name: /Open Batch/ })).toHaveCount(0);
  await recheck.click();
  await expect(badge).toContainText("Healthy");
});
