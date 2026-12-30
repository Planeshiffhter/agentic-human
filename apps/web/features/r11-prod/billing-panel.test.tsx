// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BillingPanel } from "./billing-panel";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "alpha" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "alpha" }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const account = { featureId: "R11-F20", tenantId: "alpha", status: "active",
  invoices: [{ id: "in_a", status: "paid", billed: 7, recorded: 6, matched: false }] };

it("shows discrepancies, clears details on access loss, and rejects mismatched workspaces", async () => {
  const send = vi.fn().mockResolvedValueOnce(Response.json(account))
    .mockResolvedValueOnce(Response.json({}, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ ...account, tenantId: "beta" }));
  vi.stubGlobal("fetch", send);
  render(<BillingPanel endpoint="/api/v2/r11/billing-metering" />);
  expect(await screen.findByText(/Review discrepancy/)).toBeTruthy();
  fireEvent.click(screen.getByText("Refresh billing"));
  expect(await screen.findByText(/administrator access/)).toBeTruthy();
  expect(screen.queryByText(/in_a/)).toBeNull();
  fireEvent.click(screen.getByText("Refresh billing"));
  expect(await screen.findByText(/Invalid billing account/)).toBeTruthy();
  expect(screen.queryByText(/in_a/)).toBeNull();
});

it("aborts a pending request on cancellation", async () => {
  const send = vi.fn().mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal("fetch", send);
  render(<BillingPanel endpoint="/api/v2/r11/billing-metering" />);
  fireEvent.click(await screen.findByText("Cancel"));
  expect(send.mock.calls[0]![1].signal.aborted).toBe(true);
});
