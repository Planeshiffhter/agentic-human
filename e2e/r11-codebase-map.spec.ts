import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("the codebase map discards an old symbol and hides data after access loss", async ({ page, baseURL }, testInfo) => {
  const api = new TestApiClient();
  const id = randomUUID();
  await api.login(`e2e-${id}@multica.ai`, "Graph owner");
  const workspace = await api.ensureWorkspace("Graph workspace", "graph-" + id.slice(0, 12));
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
    const feature = page.locator("article").filter({ hasText: "R11-F62" });
    await feature.getByRole("link").click();
    const panel = page.getByRole("region", { name: "Codebase map" });
    await expect(panel.getByText("No repositories indexed.")).toBeVisible();
    async function publish(name: string, expectedVersion: number) {
      const files = {
        schemaVersion: 1, repoSlug: "org/records", commitSha: (expectedVersion ? "b" : "a").repeat(40),
        expectedVersion, indexerEngine: "typescript",
        symbols: [
          { name: "work", path: "worker.ts", id: "worker.ts:1:12", line: 1 },
          { name, path: "ledger.ts", id: "ledger.ts:1:12", line: 1 },
        ],
        symbolEdges: [{ fromSymbol: "worker.ts:1:12", toSymbol: "ledger.ts:1:12", relation: "calls" }],
      };
      await panel.getByLabel("Snapshot JSON").setInputFiles({
        name: "graph-" + expectedVersion + ".json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(files)),
      });
      await panel.getByText("Publish snapshot").click();
      await expect(panel.getByText("org/records · version " + (expectedVersion + 1))).toBeVisible();
    }
    const find = panel.getByRole("button", { name: "Find relationships" });
    await publish("charge", 0);
    await panel.getByLabel("Symbol name or ID").fill("work");
    await find.click();
    await expect(panel.getByText(/charge · ledger/)).toBeVisible();
    await testInfo.attach("symbol-hop", { body: await page.screenshot(), contentType: "image/png" });
    await publish("collect", 1);
    await page.reload();
    await panel.getByLabel("Symbol name or ID").fill("charge");
    await find.click();
    await expect(panel.getByRole("alert")).toContainText("missing");
    await panel.getByLabel("Symbol name or ID").fill("work");
    await find.click();
    await expect(panel.getByText(/collect · ledger/)).toBeVisible();
    await expect(panel.getByText(/charge · ledger/)).toHaveCount(0);
    await page.context().clearCookies({ name: "multica_auth" });
    await panel.getByText("Refresh map").click();
    await expect(panel.getByRole("alert")).toContainText("Authentication required");
    await expect(panel.getByText(/org\/records/)).toHaveCount(0);
    await signIn();
    await panel.getByText("Retry").click();
    await expect(panel.getByText("org/records · version 2")).toBeVisible();
  } finally {
    await api.cleanup();
  }
});
