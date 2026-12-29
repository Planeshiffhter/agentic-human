import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { WorkflowPanel } from "./workflow-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});
function ok(version = 1) {
  const state =
    version === 1 ? "enqueued" : version === 2 ? "retrying" : "delivered";
  return Response.json({
    tenantId: "team",
    record: {
      id: "a",
      tenantId: "team",
      version,
      status: state,
      payload: {
        workflowId: "wf",
        outboxEventId: "evt",
        retryAttempt: version === 1 ? 0 : 1,
        receiptId: version === 3 ? "ack" : undefined,
      },
    },
  });
}
function mount() {
  return render(<WorkflowPanel endpoint="/events" />);
}
function start() {
  fireEvent.change(screen.getByLabelText("Workflow ID"), {
    target: { value: "wf" },
  });
  fireEvent.click(screen.getByText("Queue event"));
}
it("uses a stable key and waits for a receiver receipt", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(ok(2))
    .mockResolvedValueOnce(ok(3));
  mount();
  start();
  await screen.findByText(/No confirmation/);
  fireEvent.click(screen.getByText("Queue event"));
  fireEvent.click(await screen.findByText("Deliver event"));
  await screen.findByText("Receipt ack");
  const keys = f.mock.calls
    .slice(0, 2)
    .map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(
    f.mock.calls.slice(2).map(([, init]) => JSON.parse(String(init?.body))),
  ).toEqual([
    { schemaVersion: 1, id: "a", expectedVersion: 1, action: "claim" },
    { schemaVersion: 1, id: "a", expectedVersion: 2, action: "deliver" },
  ]);
});
it("retains an unacknowledged event and clears it on revocation", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(ok(2));
  for (const status of [503, 409, 400, 403])
    f.mockResolvedValueOnce(new Response(null, { status }));
  mount();
  start();
  fireEvent.click(await screen.findByText("Deliver event"));
  await screen.findByText(/Delivery unconfirmed/);
  expect(screen.getByText("evt")).toBeTruthy();
  for (const message of [
    /still leased/,
    /Check the workflow/,
    /Access denied/,
  ]) {
    fireEvent.click(screen.getByText("Refresh history"));
    await screen.findByText(message);
  }
  expect(screen.queryByText("evt")).toBeNull();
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
  view.rerender(<WorkflowPanel endpoint="/events" />);
  expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Workflow ID")).toHaveValue("");
});
