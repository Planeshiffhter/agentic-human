import { afterEach, it, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { HandoffForm } from "./handoff-form";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function fill() {
  fireEvent.change(screen.getByLabelText("Source repository"), {
    target: { value: "org/a" },
  });
  fireEvent.change(screen.getByLabelText("Recipient repository"), {
    target: { value: "org/b" },
  });
  fireEvent.change(screen.getByLabelText("Source commit"), {
    target: { value: "a".repeat(40) },
  });
  fireEvent.change(screen.getByLabelText("Recipient base commit"), {
    target: { value: "b".repeat(40) },
  });
  fireEvent.change(screen.getByLabelText("Context to share"), {
    target: { value: "review" },
  });
  fireEvent.click(screen.getByText("Deliver signed handoff"));
}
it("recovers a queued intent with the same delivery key after a reload", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ record: { id: "r", version: 1, status: "queued" } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ record: { id: "r", version: 1, status: "queued" } }),
    )
    .mockResolvedValueOnce(
      Response.json({
        record: {
          status: "delivered",
          payload: { receipt: { commit: "verified-id" } },
        },
      }),
    );
  const refresh = vi.fn(async () => {});
  const renderForm = () =>
    render(<HandoffForm endpoint="/handoff" refresh={refresh} />);
  const page = renderForm();
  fill();
  await screen.findByText(/Delivery unconfirmed/);
  page.unmount();
  renderForm();
  fill();
  await screen.findByText(/Verified recipient commit verified-id/);
  expect(fetch.mock.calls.map((x) => x[1]?.method)).toEqual([
    "POST",
    "PATCH",
    "POST",
    "PATCH",
  ]);
  const keys = fetch.mock.calls.map((x) =>
    new Headers(x[1]?.headers).get("idempotency-key"),
  );
  expect(keys[0]).toMatch(/^[a-f0-9]{64}$/);
  expect(new Set(keys).size).toBe(1);
});
it("does not contact the delivery action after a denied intent", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<HandoffForm endpoint="/handoff" refresh={async () => {}} />);
  fill();
  await screen.findByText(/Access denied/);
  expect(fetch).toHaveBeenCalledOnce();
});
