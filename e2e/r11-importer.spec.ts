import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("Import issues respects membership changes and server responses", async ({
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
    await owner.login("importer-" + id + "@multica.ai", "Owner");
    await other.login("importer-member-" + id + "@multica.ai", "Member");
    const ws = await owner.ensureWorkspace(
      "Import issues",
      "importer-" + id.slice(0, 10),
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
      await page.addInitScript(() => {
        if (
          !PerformanceObserver.supportedEntryTypes.includes(
            "largest-contentful-paint",
          )
        )
          return;
        const observer = new PerformanceObserver((list) => {
          const last = list.getEntries().at(-1);
          if (last)
            document.documentElement.dataset.importLcp = String(last.startTime);
        });
        observer.observe({ type: "largest-contentful-paint", buffered: true });
      });
      await page.goto("/" + ws.slug + "/r11-prod/batch4?feature=R11-F19");
      const region = page.getByRole("region", { name: "Import issues" });
      await expect(region).toBeVisible({ timeout: 20000 });
      if (process.env.R11_MEASURE_LCP === "1") {
        await expect(page.locator("html")).toHaveAttribute(
          "data-import-lcp",
          /^[0-9]/,
        );
        const lcp = Number(
          await page.locator("html").getAttribute("data-import-lcp"),
        );
        console.info("Importer LCP ms", lcp);
        expect(lcp).toBeGreaterThan(0);
        expect(lcp).toBeLessThan(1200);
      }
      return region;
    };
    const first = await open(a, owner);
    const source = "sprint-" + id;
    const data = Array.from({ length: 26 }, (_, index) => ({
      id: "external-" + index,
      title: "Task " + index + " " + id,
    }));
    await first.getByLabel("Source name").fill(source);
    await first.getByRole("button", { name: "Launch template" }).click();
    await expect(first.getByLabel("Issue data")).toHaveValue(
      /Prepare the release/,
    );
    await first
      .getByLabel("Issue data")
      .fill(JSON.stringify([...data, data[0], { id: "bad" }]));
    await first.getByRole("button", { name: "Preview import" }).click();
    await expect(first.getByText(/Check rows 28/)).toBeVisible();
    await first.getByRole("button", { name: "Import first batch" }).click();
    await expect(first.getByText(/25 of 28 processed/)).toBeVisible();
    const resumed = await open(a, owner);
    await resumed.getByRole("button", { name: "Refresh history" }).click();
    await resumed.getByRole("button", { name: "Resume import" }).click();
    await expect(
      resumed.getByText(/26 created · 1 duplicate · 1 failed/),
    ).toBeVisible();
    await resumed.getByText("View source IDs and results").click();
    await expect(resumed.getByText(/external-25 · created/)).toBeVisible();
    await expect(resumed.getByText(/Row 28 · .*INVALID_ROW/)).toBeVisible();
    const second = await open(b, other);
    await second.getByRole("button", { name: "Refresh history" }).click();
    await expect(
      second.getByRole("button", { name: "Refresh history" }),
    ).toBeEnabled();
    await expect(second.getByRole("alert")).toHaveCount(0);
    await expect(
      second.getByText("No imports for this account."),
    ).toBeVisible();
    await owner.removeMember(membership);
    const res = await b.request.get("/api/v2/r11/onboarding-importer", {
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
