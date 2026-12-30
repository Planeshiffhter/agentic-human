import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TestApiClient } from "./fixtures";

test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--allow-loopback-in-peer-connection",
    ],
  },
});

test("a real WebRTC conversation stops on workspace removal", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120000);
  if (!baseURL) throw Error("Frontend required");
  const host = new TestApiClient(),
    guest = new TestApiClient();
  const id = randomUUID();
  const a = await browser.newContext({ baseURL, permissions: ["microphone"] });
  const b = await browser.newContext({ baseURL, permissions: ["microphone"] });
  try {
    await host.login("host-" + id + "@multica.ai", "Host");
    const other = await guest.login("guest-" + id + "@multica.ai", "Guest");
    const ws = await host.ensureWorkspace("Calls", "calls-" + id.slice(0, 10));
    const member = await host.addMemberByEmail(guest.getEmail());
    await host.markUserOnboarded();
    await guest.markUserOnboarded();
    const open = async (ctx: typeof a, api: TestApiClient) => {
      const token = api.getToken();
      if (!token) throw Error("Missing token");
      await ctx.addCookies([
        { name: "multica_auth", value: token, url: baseURL, httpOnly: true },
        { name: "multica_logged_in", value: "1", url: baseURL },
      ]);
      const page = await ctx.newPage();
      await page.addInitScript((jwt) => {
        localStorage.setItem("multica_token", jwt);
        localStorage.setItem("multica:chat:isOpen", "false");
        const tracks: MediaStreamTrack[] = [];
        const original = navigator.mediaDevices.getUserMedia.bind(
          navigator.mediaDevices,
        );
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          const stream = await original(constraints);
          tracks.push(...stream.getTracks());
          return stream;
        };
        Object.defineProperty(window, "pairTracks", {
          get: () => tracks.map((t) => t.readyState),
        });
      }, token);
      await page.goto("/" + ws.slug + "/r11-prod/batch2?feature=R11-F07");
      const room = page.getByRole("region", {
        name: "Voice and screen sharing",
      });
      await expect(room).toBeVisible({ timeout: 25000 });
      const tracks = () =>
        page.evaluate(() => Reflect.get(window, "pairTracks"));
      expect(await tracks()).toEqual([]);
      return { page, room, tracks };
    };
    const one = await open(a, host),
      two = await open(b, guest);
    await one.room.getByLabel(/workspace user ID/).fill(other.user.id);
    await one.room.getByRole("button", { name: "Start call" }).click();
    await expect(one.room.locator("code")).toBeVisible({ timeout: 18000 });
    const session = await one.room.locator("code").innerText();
    await two.room.getByLabel("Invitation session ID").fill(session);
    await two.room.getByRole("button", { name: "Join call" }).click();
    for (const { room, tracks } of [one, two]) {
      await expect(room.getByRole("status")).toContainText("Connected", {
        timeout: 20000,
      });
      expect(await tracks()).toEqual(["live"]);
    }
    await host.removeMember(member);
    await expect(
      one.room.getByRole("button", { name: "Leave call" }),
    ).toBeDisabled({ timeout: 12000 });
    expect(await one.tracks()).toEqual(["ended"]);
    if (!two.page.isClosed() && (await two.room.isVisible())) {
      await expect(
        two.room.getByRole("button", { name: "Leave call" }),
      ).toBeDisabled({ timeout: 12000 });
      expect(await two.tracks()).toEqual(["ended"]);
    }
  } finally {
    await a.close();
    await b.close();
    await guest.cleanup();
    await host.cleanup();
  }
});
