import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { PdfPanel } from "./pdf-panel";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "team" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "team" }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("retries the original branded report after a lost response and clears it on denial", async () => {
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(
      Response.json({
        record: {
          tenantId: "team",
          id: crypto.randomUUID(),
          version: 1,
          status: "rendered",
          payload: { reportTitle: "Summary", brandName: "Team" },
          artifact: "/api?artifact=example",
        },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<PdfPanel endpoint="/api" />);
  fireEvent.change(screen.getByLabelText("Report title"), {
    target: { value: "Summary" },
  });
  fireEvent.change(screen.getByLabelText("Report content"), {
    target: { value: "Original" },
  });
  fireEvent.click(screen.getByText("Create PDF"));
  await screen.findByText(/No confirmation/);
  fireEvent.change(screen.getByLabelText("Report content"), {
    target: { value: "Changed" },
  });
  fireEvent.click(screen.getByText("Retry original export"));
  await screen.findByText("Summary");
  const calls = network.mock.calls.map(([, init]) => ({
    body: init?.body,
    key: new Headers(init?.headers).get("idempotency-key"),
  }));
  expect(calls[0]?.key).toBeTruthy();
  expect(calls[0]?.body).toContain("Original");
  expect(calls[0]).toEqual(calls[1]);
  fireEvent.click(screen.getByText("Download PDF"));
  await screen.findByText(/Access denied/);
  expect(screen.queryByText("Download PDF")).toBeNull();
});
