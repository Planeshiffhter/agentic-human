// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch2Workbench } from "./batch2-workbench";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "tenant-alpha" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "tenant-alpha" }));

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.restoreAllMocks();
});

describe("Batch2Workbench UI", () => {
  it("renders empty state, healthy badge, and executes live CRUD create", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F06",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 3.4,
          records: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          record: {
            id: "rec-f06-1",
            tenantId: "tenant-alpha",
            idempotencyKey: "ui-f06-1",
            status: "active",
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
          featureId: "R11-F06",
          tenantId: "tenant-alpha",
          degradedMode: false,
          latencyMs: 2.1,
          records: [
            {
              id: "rec-f06-1",
              tenantId: "tenant-alpha",
              idempotencyKey: "ui-f06-1",
              status: "active",
              payload: {},
              auditChecksum: "abcdef1234567890",
              version: 1,
              updatedAt: new Date().toISOString(),
            },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<Batch2Workbench />);

    await waitFor(() => {
      expect(screen.getByText(/No R11-F06 records found/i)).toBeTruthy();
    });
    expect(screen.getByTestId("health-badge").textContent).toBe("Healthy");

    fireEvent.change(screen.getByLabelText(/Record label or prompt/i), {
      target: { value: "cross-repo-search" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create R11-F06/i }));

    await waitFor(() => {
      expect(screen.getByText("rec-f06-1")).toBeTruthy();
    });
  });

  it("renders degraded fallback badge and error alert on auth/server failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F06",
          tenantId: "tenant-alpha",
          degradedMode: true,
          latencyMs: 9.8,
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

    render(<Batch2Workbench />);

    await waitFor(() => {
      expect(screen.getByTestId("health-badge").textContent).toBe(
        "Degraded Fallback Active"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F10/i }));
    fireEvent.click(screen.getByRole("button", {name:"Refresh history"}));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Workspace access denied");
      expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v2/r11/ai-router-dlp");
      expect(fetchMock.mock.calls[1]?.[1]?.headers.get("x-workspace-id")).toBe("tenant-alpha");
    });
  });
});
