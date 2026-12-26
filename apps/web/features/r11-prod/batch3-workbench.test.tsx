// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "tenant-alpha" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "tenant-alpha" }));
import { Batch3Workbench } from "./batch3-workbench";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Batch3Workbench UI", () => {
  it("renders empty state, healthy badge, and creates an R11-F11 record", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F11",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 2.3,
          records: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          record: {
            id: "rec-f11-1",
            tenantId: "tenant-alpha",
            idempotencyKey: "ui-f11-1",
            status: "alerting",
            payload: {},
            auditChecksum: "1234567890abcdef",
            version: 1,
            updatedAt: new Date().toISOString(),
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F11",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 1.9,
          records: [
            {
              id: "rec-f11-1",
              tenantId: "tenant-alpha",
              idempotencyKey: "ui-f11-1",
              status: "alerting",
              payload: {},
              auditChecksum: "1234567890abcdef",
              version: 1,
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<QueryClientProvider client={new QueryClient()}><Batch3Workbench /></QueryClientProvider>);

    await waitFor(() => {
      expect(screen.getByText(/No R11-F11 records found/i)).toBeTruthy();
    });
    expect(screen.getByTestId("health-badge").textContent).toBe("Healthy");

    fireEvent.change(screen.getByLabelText(/Record label or query/i), {
      target: { value: "trace-high-lat" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create R11-F11/i }));

    await waitFor(() => {
      expect(screen.getByText("rec-f11-1")).toBeTruthy();
    });
  });

  it("renders degraded fallback badge and displays auth error alert", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F11",
          tenantId: "tenant-alpha",
          degradedMode: true,
          latencyMs: 11.4,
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

    render(<QueryClientProvider client={new QueryClient()}><Batch3Workbench /></QueryClientProvider>);

    await waitFor(() => {
      expect(screen.getByTestId("health-badge").textContent).toBe(
        "Degraded Fallback Active"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F15/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Workspace access required");
    });
  });
});
