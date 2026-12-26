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
