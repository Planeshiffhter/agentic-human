import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { SearchPanel } from "./search-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});

const mount = () => render(<SearchPanel endpoint="/api" />);
const start = () => {
  fireEvent.change(screen.getByLabelText("Search issues"), {
    target: { value: "test" },
  });
  fireEvent.click(screen.getByText("Search"));
};
const row = {
  tenantId: "team",
  id: "one",
  version: 1,
  status: "pending_approval",
  payload: { results: [{ id: "a", title: "test", rrfScore: 0.03 }] },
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
  fireEvent.click(screen.getByText("Search"));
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
  view.rerender(<SearchPanel endpoint="/api" />);
  expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Search issues")).toHaveValue("");
});
it("shows empty rankings and removes a versioned checkpoint", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        records: [{ ...row, payload: { results: [] } }],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        record: { ...row, status: "deleted" },
      }),
    );
  mount();
  fireEvent.click(screen.getByText("Refresh history"));
  await screen.findByText("No visible matches.");
  fireEvent.click(screen.getByText("Remove from history"));
  await screen.findByText("Removed from history.");
  expect(f.mock.calls[1]?.[1]?.method).toBe("DELETE");
  expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
    schemaVersion: 1,
    id: "one",
    expectedVersion: 1,
  });
});
