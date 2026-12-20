import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch16Workbench } from "./batch16-workbench";

describe("Batch16Workbench", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Batch 16 tabs, empty state, and switches across features", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ records: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    render(<Batch16Workbench workspaceId="ws-test" />);
    expect(
      screen.getByText(/Batch 16 Workbench \(R11-F76–R11-F80\)/i)
    ).toBeTruthy();

    await waitFor(() => {
      expect(
        screen.getByText(/No R11-F76 records found for this workspace yet/i)
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "R11-F80" }));
    await waitFor(() => {
      expect(
        screen.getByText(/R11-F80: Autonomous Natural-Language AI Execution/i)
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

    render(<Batch16Workbench workspaceId="ws-test" />);
    await waitFor(() => {
      expect(screen.getByText("Degraded")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain(
        "Database unavailable"
      );
    });
  });
});
