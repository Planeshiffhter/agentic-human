// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";

vi.mock("@multica/core/platform", () => ({ getCurrentWsId: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

it("selects the current workspace and removes stale scope when it is cleared", async () => {
  const sent: RequestInit[] = [];
  vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
    sent.push(init);
    return Response.json({});
  });
  vi.mocked(getCurrentWsId).mockReturnValueOnce("current").mockReturnValueOnce(null);
  const headers = { "x-workspace-id": "stale", "content-type": "application/json" };
  await workspaceRequest("/api/v2/r11/test", { headers });
  await workspaceRequest("/api/v2/r11/test", { headers });
  expect(new Headers(sent[0]?.headers).get("x-workspace-id")).toBe("current");
  expect(new Headers(sent[1]?.headers).has("x-workspace-id")).toBe(false);
  expect(new Headers(sent[1]?.headers).get("content-type")).toBe("application/json");
  expect(sent[0]?.credentials).toBe("same-origin");
});
it("sends the readable session proof only on local document routes", async () => {
  const send = vi.fn(async (_path: string, _init: RequestInit) => Response.json({}));
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("document", { cookie: "multica_csrf=legacy; multica_csrf_session=current" });
  await workspaceRequest("/api/v2/r11/sync-hub?roomId=id", {});
  await workspaceRequest("/api/v2/r11/co-editing-presence", {});
  await workspaceRequest("/api/v2/r11/crdt-multiplayer?roomId=id", {});
  await workspaceRequest("/api/v2/r11/crdt-multiplayer-elsewhere", {});
  await workspaceRequest("https://different.example/api/v2/r11/sync-hub", {});
  expect(send.mock.calls.map(([, init]) => new Headers(init.headers).get("x-csrf-token"))).toEqual(["current", "current", "current", null, null]);
  expect(send.mock.calls[0]?.[1].redirect).toBe("error");
  expect(send.mock.calls[2]?.[1].redirect).toBe("error");
});
