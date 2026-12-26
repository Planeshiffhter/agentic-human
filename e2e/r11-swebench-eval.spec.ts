import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Repository evaluation verifies pinned reports and recovers from lost authorization", async ({ page, baseURL }, testInfo) => {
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
    const feature = page.locator("article").filter({ hasText: "R11-F67" });
    await feature.getByRole("link").click();

    const panel = page.getByRole("region", { name: "Repository evaluation", exact: true });

    const report = {
    schemaVersion: 1, revision: "a".repeat(40), snapshot: "a".repeat(40), manifestDigest: "f".repeat(64),
    corpus: "math", version: 1, cutoff: 1640000000, models: ["model1","model2"],
    examples: [{ id: "add", path: "math.mjs", base: "b".repeat(40), solution: "c".repeat(40), timestamp: 1690000000,
      before: { outcome: "fail", passed: 0, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
      reference: { outcome: "pass", passed: 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: "b".repeat(64) },
      runs: ["d","e"].map((c,i) => ({ commit: c.repeat(40), model: "model"+(i+1), outcome: i ? "fail" : "pass",
        passed: i ? 0 : 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: c.repeat(64) })) }],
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
    await expect(panel.getByRole("status")).toContainText("Recorded scored");
    await page.reload();
    await expect(panel.locator("article")).toContainText(report.revision);
    await commit.fill(report.revision);
    await select({ ...report, cutoff: 1690000000 });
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
