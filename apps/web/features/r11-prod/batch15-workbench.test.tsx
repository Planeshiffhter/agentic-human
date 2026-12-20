import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch15Workbench } from "./batch15-workbench";

describe("Batch15Workbench", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Batch 15 tabs, empty state, and switches across features", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ records: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    render(<Batch15Workbench workspaceId="ws-test" />);
    expect(
      screen.getByText(/Batch 15 Workbench \(R11-F71–R11-F75\)/i)
    ).toBeTruthy();

    await waitFor(() => {
      expect(
        screen.getByText(/No R11-F71 records found for this workspace yet/i)
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "R11-F74" }));
    await waitFor(() => {
      expect(
        screen.getByText(/R11-F74: R03 Event-Driven On-Call Triage/i)
      ).toBeTruthy();
    });
  });

  it("shows degraded badge and alert on API failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: "Database unavailable" } }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    );

    render(<Batch15Workbench workspaceId="ws-test" />);
    await waitFor(() => {
      expect(screen.getByText("Degraded")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain(
        "Database unavailable"
      );
    });
  });
});
