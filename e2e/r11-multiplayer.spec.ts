import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test("two editors see the same durable snapshot and removed members lose access", async ({ browser, baseURL }) => {
  if (!baseURL) throw Error("A browser origin is required");
  const owner = new TestApiClient();
  const peer = new TestApiClient();
  const id = randomUUID();
  const a = await browser.newContext({ baseURL });
  const b = await browser.newContext({ baseURL });
  try {
    await owner.login("snapshot-" + id + "@multica.ai", "Owner");
    await peer.login("peer-" + id + "@multica.ai", "Peer");
    const ws = await owner.ensureWorkspace("Shared writing", "room-" + id.slice(0, 10));
    const member = await owner.addMemberByEmail(peer.getEmail());
    await owner.markUserOnboarded();
    await peer.markUserOnboarded();
    const doc = await owner.createDoc("Shared notes", "Starting text");
    const open = async (ctx: typeof a, user: TestApiClient) => {
      const token = user.getToken();
      const csrf = user.getSessionCsrf();
      if (!token || !csrf) throw Error("Missing browser session");
      await ctx.addCookies([
        { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
        { name: "multica_csrf_session", value: csrf, url: baseURL },
        { name: "multica_logged_in", value: "1", url: baseURL },
      ]);
      const page = await ctx.newPage();
      await page.addInitScript(jwt => {
        localStorage.setItem("multica_token", jwt);
        localStorage.setItem("multica:chat:isOpen", "false");
      }, token);
      await page.goto("/" + ws.slug + "/r11-prod/batch5?feature=R11-F22");
      const panel = page.getByRole("region", { name: "Shared document snapshots" });
      await panel.getByRole("combobox").selectOption(doc.id, { timeout: 15000 });
      return panel;
    };
    const first = await open(a, owner);
    await expect(first.getByText(/No snapshots/)).toBeVisible();
    await first.getByRole("button", { name: "Save snapshot" }).click();
    const stamp = first.getByText(/Revision \d+ · saved/);
    await expect(stamp).toBeVisible();
    const second = await open(b, peer);
    await expect(second.getByText(await stamp.innerText(), { exact: true })).toBeVisible();
    await first.getByRole("button", { name: "Archive" }).click();
    await expect(first.getByText(/· archived/)).toBeVisible();
    await second.getByRole("button", { name: "Reconnect" }).click();
    await expect(second.getByText(/· archived/)).toBeVisible();
    await owner.removeMember(member);
    const denied = await b.request.get("/api/v2/agentic_human/r11-crdt-multiplayer-co-editing-presence?roomId=" + doc.id,
      { headers: { "x-workspace-id": ws.id, "x-csrf-token": peer.getSessionCsrf()! } });
    expect(denied.status()).toBe(403);
    expect(await denied.text()).not.toContain("stateSha256");
    await first.getByRole("button", { name: "Remove snapshot" }).click();
    await expect(first.getByText(/No snapshots/)).toBeVisible();
  } finally {
    await Promise.all([a.close(), b.close()]);
    await peer.cleanup();
    await owner.cleanup();
  }
});
