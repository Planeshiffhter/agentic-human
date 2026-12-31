import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { RebacPanel } from "./rebac-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});
const receipt = {
  tenantId: "team",
  id: "1",
  version: 1,
  payload: { object: "workspace:self", outboxEventId: "event-one" },
};
const list = (degradedMode = false) =>
  Response.json({ tenantId: "team", records: [receipt], degradedMode });
it("reuses a lost receipt and drops all evidence after permission removal", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(Response.json({ tenantId: "team" }))
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<RebacPanel endpoint="/check" />);
  fireEvent.click(screen.getByText("Verify edit access"));
  await screen.findByText(/No confirmation/);
  fireEvent.click(screen.getByText("Verify edit access"));
  await screen.findByText("event-one");
  const keys = fetcher.mock.calls
    .slice(0, 2)
    .map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  fireEvent.click(screen.getByText("Recheck"));
  await screen.findByText(/Access denied/);
  expect(screen.queryByText("event-one")).toBeNull();
});
it("keeps cached history read-only and cancels work when changing workspace", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(list(true))
    .mockImplementation(() => new Promise(() => {}));
  const app = render(<RebacPanel endpoint="/check" />);
  fireEvent.click(screen.getByText("Refresh history"));
  await screen.findByText("event-one");
  expect(screen.getByText("Delete receipt")).toBeDisabled();
  expect(screen.getByText("Verify edit access")).toBeDisabled();
  fireEvent.click(screen.getByText("Refresh history"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  fireEvent.change(screen.getByLabelText("Resource ID"), {
    target: { value: "doc:a" },
  });
  fireEvent.click(screen.getByText("Refresh history"));
  state.ws = "other";
  app.rerender(<RebacPanel endpoint="/check" />);
  expect(fetcher.mock.calls[2]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.queryByText("event-one")).toBeNull();
  expect(screen.getByLabelText("Resource ID")).toHaveValue("workspace:self");
});
it("handles empty history, version conflicts, invalid input and interrupted authorization", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ tenantId: "team", records: [] }))
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  render(<RebacPanel endpoint="/check" />);
  const refresh = screen.getByText("Refresh history");
  fireEvent.click(refresh);
  await screen.findByText(/No receipts/);
  fireEvent.click(refresh);
  await screen.findByText("event-one");
  fireEvent.click(screen.getByText("Delete receipt"));
  await screen.findByText(/receipt changed/);
  fireEvent.click(refresh);
  await screen.findByText(/Use a valid/);
  fireEvent.click(refresh);
  await screen.findByText(/Authorization unavailable/);
});
