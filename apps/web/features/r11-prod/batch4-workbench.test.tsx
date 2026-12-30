// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch4Workbench } from "./batch4-workbench";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "tenant-alpha" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "tenant-alpha" }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Batch4Workbench UI", () => {
  it("renders empty state, healthy badge, and creates an R11-F16 record", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F16",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 1.8,
          records: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          record: {
            id: "rec-f16-1",
            tenantId: "tenant-alpha",
            idempotencyKey: "ui-f16-1",
            status: "frozen",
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
          featureId: "R11-F16",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 1.5,
          records: [
            {
              id: "rec-f16-1",
              tenantId: "tenant-alpha",
              idempotencyKey: "ui-f16-1",
              status: "frozen",
              payload: {},
              auditChecksum: "abcdef1234567890",
              version: 1,
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<Batch4Workbench />);

    await waitFor(() => {
      expect(screen.getByText(/No R11-F16 records found/i)).toBeTruthy();
    });
    expect(screen.getByTestId("health-badge").textContent).toBe("Healthy");

    fireEvent.change(screen.getByLabelText(/Record label or period/i), {
      target: { value: "sdk-grant-prod" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create R11-F16/i }));

    await waitFor(() => {
      expect(screen.getByText("rec-f16-1")).toBeTruthy();
    });
  });

  it("renders degraded fallback badge and displays auth error alert", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F16",
          tenantId: "tenant-alpha",
          degradedMode: true,
          latencyMs: 8.2,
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

    render(<Batch4Workbench />);

    await waitFor(() => {
      expect(screen.getByTestId("health-badge").textContent).toBe(
        "Degraded Fallback Active"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F20/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Authentication required");
    });
  });
});
