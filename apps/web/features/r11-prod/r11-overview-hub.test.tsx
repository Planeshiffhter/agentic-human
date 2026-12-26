import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { R11OverviewHub } from "./r11-overview-hub";

describe("R11OverviewHub", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("displays live DB health status, renders all 80 features, and filters by search/batch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "healthy",
            database: { status: "connected", probeLatencyMs: 3.4 },
            batchesRegistered: 16,
            featuresTotal: 80,
            checkedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    render(<R11OverviewHub workspaceSlug="acme" />);

    await waitFor(() => {
      expect(screen.getByTestId("r11-overview-health-badge").textContent).toContain("Healthy");
    });

    expect(screen.getByText(/R11-F01 • Batch 1/i)).toBeTruthy();
    expect(screen.getByText(/R11-F80 • Batch 16/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Filter R11 features"), {
      target: { value: "Firecracker" },
    });
    expect(screen.getByText(/Sub-Second Firecracker MicroVM Snapshot Pool/i)).toBeTruthy();
    expect(screen.queryByText(/Yjs\/Hocuspocus Shared CRDT Sync Hub/i)).toBeNull();
  });

  it("shows degraded status if the server returns incomplete health data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ status: "healthy" })));
    render(<R11OverviewHub workspaceSlug="acme" />);
    await waitFor(() => expect(screen.getByTestId("r11-overview-health-badge").textContent).toContain("Degraded"));
  });
});
