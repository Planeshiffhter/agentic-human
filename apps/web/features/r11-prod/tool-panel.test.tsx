import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { ToolPanel } from "./tool-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});

const mount = () => render(<ToolPanel endpoint="/api" />);
const start = () => {
  fireEvent.change(screen.getByLabelText("Document ID"), {
    target: { value: "test" },
  });
  fireEvent.click(screen.getByText("Request approval"));
};
const row = {
  tenantId: "team",
  id: "one",
  version: 1,
  status: "pending_approval",
  payload: {
    own: true,
    toolName: "document.summary",
    params: { documentId: "test", maxWords: 100 },
    expiresAt: 1800000000000,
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
  fireEvent.click(screen.getByText("Request approval"));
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
  view.rerender(<ToolPanel endpoint="/api" />);
  expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Document ID")).toHaveValue("");
});
it("shows execution only for approved requests and clears returned content on refresh", async () => {
  const approved = { ...row, status: "approved" };
  const reviewing = {
    ...row,
    payload: { ...row.payload, canReview: true, own: false },
  };
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ tenantId: "team", records: [reviewing] }),
    )
    .mockResolvedValueOnce(
      Response.json({ tenantId: "team", record: approved }),
    )
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        record: { ...row, status: "executed" },
        output: "Result",
      }),
    )
    .mockResolvedValueOnce(Response.json({ tenantId: "team", records: [] }));
  mount();
  fireEvent.click(screen.getByText("Refresh history"));
  fireEvent.click(await screen.findByText("Approve"));
  fireEvent.click(await screen.findByText("Run approved tool"));
  await screen.findByText("Result");
  expect(
    f.mock.calls
      .slice(1)
      .map(([, init]) => JSON.parse(String(init?.body)).action),
  ).toEqual(["approve", "execute"]);
  fireEvent.click(screen.getByText("Refresh history"));
  await screen.findByText("No visible tool requests.");
  expect(screen.queryByText("Result")).toBeNull();
});
