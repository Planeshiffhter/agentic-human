// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch4Workbench } from "./batch4-workbench";

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "tenant-alpha",
}));
vi.mock("@multica/core/platform", () => ({
  getCurrentWsId: () => "tenant-alpha",
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Batch4Workbench UI", () => {
  it("creates a scoped R11-F16 grant and clears its key on tab switch", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ tenantId: "tenant-alpha", records: [] }),
      )
      .mockResolvedValueOnce(
        Response.json({
          tenantId: "tenant-alpha",
          sdkKey: "only-once",
          record: {
            id: "rec-f16-1",
            version: 1,
            tenantId: "tenant-alpha",
            status: "frozen",
            payload: { grantName: "sdk-grant-prod", scopes: ["issues:read"] },
          },
        }),
      )
      .mockResolvedValue(
        Response.json({
          tenantId: "tenant-alpha",
          records: [],
          degradedMode: false,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<Batch4Workbench />);
    fireEvent.click(screen.getByText("Refresh history"));
    await screen.findByText("No SDK grants.");
    fireEvent.change(screen.getByLabelText("Grant name"), {
      target: { value: "sdk-grant-prod" },
    });
    fireEvent.click(screen.getByText("Create grant"));
    await screen.findByText("rec-f16-1");
    expect(screen.getByLabelText("SDK key")).toHaveValue("only-once");
    fireEvent.click(screen.getByRole("button", { name: /R11-F18/i }));
    await screen.findByText(/No R11-F18 records found/i);
    expect(screen.getByTestId("health-badge")).toHaveTextContent("Healthy");
    expect(screen.queryByLabelText("SDK key")).toBeNull();
  });

  it("renders degraded fallback badge and displays auth error alert", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          featureId: "R11-F18",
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
    fireEvent.click(screen.getByRole("button", { name: /R11-F18/i }));

    await waitFor(() => {
      expect(screen.getByTestId("health-badge").textContent).toBe(
        "Degraded Fallback Active",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F20/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Authentication required",
      );
    });
  });
});
