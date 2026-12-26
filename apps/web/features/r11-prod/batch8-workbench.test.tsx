import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Batch8Workbench } from "./batch8-workbench";

describe("Batch8Workbench (R11-F36..F40)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders empty state, creates a record, switches tabs, and surfaces degraded errors", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ records: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            record: {
              id: "rec-f36-1",
              tenantId: "tenant-a",
              idempotencyKey: "k1",
              status: "replicated_active",
              payload: {},
              auditChecksum: "abcdef1234567890",
              version: 1,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            records: [
              {
                id: "rec-f36-1",
                tenantId: "tenant-a",
                idempotencyKey: "k1",
                status: "replicated_active",
                payload: {},
                auditChecksum: "abcdef1234567890",
                version: 1,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Tenant circuit breaker is open." }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        })
      );

    vi.stubGlobal("fetch", fetchMock);

    render(<Batch8Workbench />);

    await waitFor(() => {
      expect(screen.getByText(/No R11-F36 records found/i)).toBeTruthy();
    });
    expect(screen.getByTestId("batch8-health-badge").textContent).toBe("Healthy");

    fireEvent.click(screen.getByRole("button", { name: /Create R11-F36 Record/i }));

    await waitFor(() => {
      expect(screen.getByText(/rec-f36-1 \(v1\)/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F40: Final Platform Integration/i }));

    await waitFor(() => {
      expect(screen.getByTestId("batch8-health-badge").textContent).toBe("Degraded");
      expect(screen.getByRole("alert").textContent).toContain("Tenant circuit breaker is open.");
    });
  });
});
