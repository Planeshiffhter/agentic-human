import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("a bounded contract yields a verified receipt or a reproducible counterexample", async ({ page, baseURL }, testInfo) => {
  const api = new TestApiClient();
  const id = randomUUID();
  await api.login(`e2e-${id}@multica.ai`, "Contract owner");
  const workspace = await api.ensureWorkspace("Contract workspace", "contract-" + id.slice(0, 12));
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
    const feature = page.locator("article").filter({ hasText: "R11-F66" });
    await feature.getByRole("link").click();
    const panel = page.getByRole("region", { name: "Finite verification" });
    const submit = panel.getByRole("button", { name: "Check invariants" });
    const editor = panel.getByLabel("Contract JSON");
    await expect(panel.getByText("No verification results yet.")).toBeVisible();
    const model = {
      schemaVersion: 1, repoSlug: "test/payments", prNumber: 10, revision: "d".repeat(40),
      variables: [{ name: "x", min: -4, max: 4 }],
      invariants: [{ name: "square", left: ["x", "x", "*"], relation: ">=", right: [0] }],
    };
    await editor.fill(JSON.stringify(model));
    await submit.click();
    await expect(panel.getByText("Proved within bounds")).toBeVisible();
    await expect(panel.getByText(/^Proof SHA-256 [a-f0-9]{64}$/)).toBeVisible();
    const file = page.waitForEvent("download");
    await panel.getByText("Save receipt").click();
    expect((await file).suggestedFilename()).toMatch(/\.json$/);
    await editor.fill(JSON.stringify({ ...model, invariants: [{ name: "positive", left: ["x"], relation: ">", right: [0] }] }));
    await submit.click();
    const failed = panel.locator("article").filter({ hasText: "Counterexample found" });
    await expect(failed).toContainText('{"x":-4}');
    await expect(failed.getByText(/Proof SHA/)).toHaveCount(0);
    await page.reload();
    await expect(failed).toContainText('{"x":-4}');
    await failed.getByText("Load original contract").click();
    await expect(editor).toHaveValue(/positive/);
    await testInfo.attach("bounded-witness", { body: await page.screenshot(), contentType: "image/png" });
    await editor.fill(JSON.stringify({ ...model, maxCases: 1 }));
    await submit.click();
    await expect(panel.getByText(/Inconclusive.*case limit/)).toBeVisible();
    await page.context().clearCookies({ name: "multica_auth" });
    await panel.getByText("Refresh results").click();
    await expect(panel.getByRole("alert")).toContainText("Workspace access required");
    await expect(failed).toHaveCount(0);
    await signIn();
    await panel.getByText("Retry").click();
    await expect(failed).toBeVisible();
  } finally {
    await api.cleanup();
  }
});
