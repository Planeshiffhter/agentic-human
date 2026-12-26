// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch5Workbench } from "./batch5-workbench";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Batch5Workbench UI", () => {
  it("renders empty state, healthy badge, and creates an R11-F21 record", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F21",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 1.6,
          records: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          record: {
            id: "rec-f21-1",
            tenantId: "tenant-alpha",
            idempotencyKey: "ui-f21-1",
            status: "target_met",
            payload: {},
            auditChecksum: "abcdef1234567890",
            version: 1,
            updatedAt: new Date().toISOString(),
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F21",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 1.2,
          records: [
            {
              id: "rec-f21-1",
              tenantId: "tenant-alpha",
              idempotencyKey: "ui-f21-1",
              status: "target_met",
              payload: {},
              auditChecksum: "abcdef1234567890",
              version: 1,
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<Batch5Workbench />);

    await waitFor(() => {
      expect(screen.getByText(/No R11-F21 records found/i)).toBeTruthy();
    });
    expect(screen.getByTestId("health-badge").textContent).toBe("Healthy");

    fireEvent.change(screen.getByLabelText(/Record name or flag key/i), {
      target: { value: "edge-bench-prod" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create R11-F21/i }));

    await waitFor(() => {
      expect(screen.getByText("rec-f21-1")).toBeTruthy();
    });
  });

  it("renders degraded fallback badge and displays auth error alert", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F21",
          tenantId: "tenant-alpha",
          degradedMode: true,
          latencyMs: 7.4,
          records: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({
          error: { code: "UNAUTHORIZED", message: "Authentication required" },
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<Batch5Workbench />);

    await waitFor(() => {
      expect(screen.getByTestId("health-badge").textContent).toBe(
        "Degraded Fallback Active"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F25/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Authentication required");
    });
  });
});
