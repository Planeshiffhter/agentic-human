import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Artifact provenance verifies pinned reports and recovers from lost authorization", async ({ page, baseURL }, testInfo) => {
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
    const feature = page.locator("article").filter({ hasText: "R11-F69" });
    await feature.getByRole("link").click();

    const panel = page.getByRole("region", { name: "Artifact provenance", exact: true });

    const report = {
    schemaVersion: 1, revision: "a".repeat(40), artifact: { revision: "a".repeat(40), path: "math.mjs",
      bytes: "ZXhwb3J0IGNvbnN0IHggPSAxOwpleHBvcnQgY29uc3QgeSA9IDI7Cg==",
      sha256: "ce762e375989b96dce8b33cdbb9abe355a86b018515fcfc770f9416b19712a24" },
    components: [{ name: "sample", version: "1.0" }],
    attribution: [{ start: 1, end: 1, author: "human" }, { start: 2, end: 2, author: "ai", model: "tool-v1" }],
  };
    const commit = panel.getByLabel("Target commit");
    const upload = panel.getByLabel(/Report JSON/);
    const submit = panel.getByRole("button", { name: "Check report" });
    const select = (value: unknown) => upload.setInputFiles({
      name: "report.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)),
    });
    await expect(panel.getByText("No reports yet.")).toBeVisible();
    await commit.fill("f".repeat(40));
    await select(report);
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("Revision");
    await commit.fill(report.revision);
    await submit.click();
    await expect(panel.getByRole("status")).toContainText("Recorded signed");
    await page.reload();
    await expect(panel.locator("article")).toContainText(report.revision);
    await commit.fill(report.revision);
    report.artifact.bytes = "ZGlmZg==";
    await select(report);
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("Invalid report");
    await testInfo.attach("release-evidence", { body: await page.screenshot(), contentType: "image/png" });
    await page.context().clearCookies({ name: "multica_auth" });
    await panel.getByText("Refresh history").click();
    await expect(panel.getByRole("alert")).toContainText("Workspace access required");
    await expect(panel.locator("article")).toHaveCount(0);
    await signIn();
    await panel.getByText("Retry").click();
    await expect(panel.locator("article").first()).toBeVisible();
  } finally { await api.cleanup(); }
});
