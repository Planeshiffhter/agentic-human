import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { SdkPanel } from "./sdk-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});

const mount = () => render(<SdkPanel endpoint="/api" />);
const start = () => {
  fireEvent.change(screen.getByLabelText("Grant name"), {
    target: { value: "test" },
  });
  fireEvent.click(screen.getByText("Create grant"));
};
const row = {
  tenantId: "team",
  id: "one",
  version: 1,
  status: "frozen",
  payload: {
    grantName: "test",
    sdkLanguage: "go",
    scopes: ["issues:read"],
    keyPrefix: "r11_v1_abc",
    schemaChecksum: "schema",
    sdkChecksum: "client",
  },
};
const ok = () => Response.json({ tenantId: "team", record: row });
it("retries the same operation and discards history on permission loss", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(ok());
  for (const status of [400, 409, 503, 403])
    f.mockResolvedValueOnce(new Response("private", { status }));
  mount();
  start();
  await screen.findByText(/No confirmation/);
  fireEvent.click(screen.getByText("Create grant"));
  await screen.findByText("test");
  const keys = f.mock.calls
    .slice(0, 2)
    .map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  for (const message of [
    /Check the supplied/,
    /changed or expired/,
    /Service unavailable/,
    /Access denied/,
  ]) {
    fireEvent.click(screen.getByText("Refresh history"));
    await screen.findByText(message);
    expect(screen.queryByText("private")).toBeNull();
  }
  expect(screen.queryByText("test")).toBeNull();
});
it("cancels requests and clears drafts on workspace change", () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => new Promise(() => {}));
  const view = mount();
  start();
  fireEvent.click(screen.getByText("Cancel"));
  expect(f.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  start();
  state.ws = "other";
  view.rerender(<SdkPanel endpoint="/api" />);
  expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Grant name")).toHaveValue("");
});
it("reveals the key once, revokes by version and does not cache it across workspace changes", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ tenantId: "team", record: row, sdkKey: "one-time" }),
    )
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        record: { ...row, status: "revoked", version: 2 },
      }),
    );
  const view = mount();
  fireEvent.change(screen.getByLabelText("Language"), {
    target: { value: "go" },
  });
  start();
  const input = await screen.findByLabelText("SDK key");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveValue("one-time");
  expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({
    grantName: "test",
    contractVersion: "v1.0",
    sdkLanguage: "go",
    scopes: ["issues:read"],
  });
  fireEvent.click(screen.getByText("Show key"));
  expect(input).toHaveAttribute("type", "text");
  fireEvent.click(screen.getByText("Revoke grant"));
  await screen.findByText("revoked");
  expect(screen.queryByLabelText("SDK key")).toBeNull();
  expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
    schemaVersion: 1,
    id: "one",
    expectedVersion: 1,
    action: "revoke",
  });
  f.mockResolvedValueOnce(ok());
  start();
  await screen.findByText(/Grant already exists/);
  expect(screen.queryByLabelText("SDK key")).toBeNull();
  f.mockResolvedValueOnce(
    Response.json({ tenantId: "team", record: row, sdkKey: "private" }),
  );
  start();
  await screen.findByLabelText("SDK key");
  state.ws = "other";
  view.rerender(<SdkPanel endpoint="/api" />);
  expect(screen.queryByLabelText("SDK key")).toBeNull();
});
