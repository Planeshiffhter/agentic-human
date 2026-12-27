import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch13Workbench } from "./batch13-workbench";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "tenant-1" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "tenant-1" }));

describe("Batch13Workbench (R11-F61..F65)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders empty state, creates a record, switches tabs, and surfaces degraded errors", async () => {
    const createdRecord = {
      id: "rec-f61-1",
      tenantId: "tenant-1",
      idempotencyKey: "f61-idem-1",
      status: "active",
      payloadJson: { repoSlug: "Planeshiffhter/agentic-human", slaCompliant: true },
      auditChecksum: "a".repeat(64),
      version: 1,
      createdAt: "2026-12-19T00:00:00Z",
      updatedAt: "2026-12-19T00:00:00Z",
    };

    let created = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v2/r11/codebase-map")) {
        return new Response(
          JSON.stringify({ error: { message: "Authentication required" } }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
      if (init?.method === "POST") {
        created = true;
        return new Response(JSON.stringify({ record: createdRecord }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ records: created ? [createdRecord] : [] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    render(<QueryClientProvider client={new QueryClient()}><Batch13Workbench /></QueryClientProvider>);

    expect(
      await screen.findByText(/No records persisted yet for R11-F61/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Create R11-F61 Record/i }));

    await waitFor(() => {
      expect(screen.getByText(/Saved R11-F61 record rec-f61-1/i)).toBeTruthy();
    });
    expect(screen.getByText(/rec-f61-1 · v1 · active/i)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("tab", { name: /R11-F62: Legacy Codebase Archaeological Map/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Authentication required"
      );
    });
    expect(screen.getByTestId("batch13-health-badge").textContent).toBe(
      "Degraded"
    );
  });
});
