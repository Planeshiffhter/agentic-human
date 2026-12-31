import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApprovalQueue } from "./approval-queue";

afterEach(() => vi.unstubAllGlobals());
const pending = {
  id: "policy",
  version: 3,
  status: "pending",
  payloadJson: {
    toolName: "inspect",
    requestedScope: "repo:read",
    rationale: "check",
  },
};
const list = (...items: unknown[]) => Response.json({ items });

it("uses one key after a lost reply, then rejects the reviewed version", async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(list())
    .mockRejectedValueOnce(new Error("Lost response"))
    .mockResolvedValueOnce(Response.json({ idempotentReplay: true }))
    .mockResolvedValueOnce(list(pending))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(list({ ...pending, status: "rejected" }));
  vi.stubGlobal("fetch", mock);
  render(<ApprovalQueue endpoint="/review" />);
  await screen.findByText("No policies in this workspace.");
  for (const [label, value] of [
    ["Tool", "inspect"],
    ["Requested scope", "repo:read"],
    ["Reason", "check"],
  ] as const) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  const submit = screen.getByRole("button", { name: "Request review" });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent("Lost response");
  fireEvent.click(submit);
  const reject = await screen.findByRole("button", { name: "Reject policy" });
  const key = (i: number) =>
    mock.mock.calls[i]![1].headers.get("idempotency-key");
  expect(key(1)).toBeTruthy();
  expect(key(2)).toBe(key(1));
  fireEvent.click(reject);
  await screen.findByText(/rejected/);
  expect(JSON.parse(mock.mock.calls[4]![1].body)).toEqual({
    id: "policy",
    expectedVersion: 3,
    status: "rejected",
  });
  expect(screen.queryByText("Approve policy")).not.toBeInTheDocument();
});

it("clears private records on access loss and keeps spent receipts read only", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(list({ ...pending, status: "consumed" }))
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  );
  render(<ApprovalQueue endpoint="/review" />);
  await screen.findByText(/Dispatch reserved/);
  expect(screen.queryByText("Approve policy")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Refresh queue" }));
  await screen.findByRole("alert");
  expect(screen.queryByText(/repo:read/)).not.toBeInTheDocument();
});
