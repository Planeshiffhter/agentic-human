// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "tenant-alpha",
}));
vi.mock("@multica/core/platform", () => ({
  getCurrentWsId: () => "tenant-alpha",
}));
import { Batch3Workbench } from "./batch3-workbench";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Batch3Workbench UI", () => {
  it("renders empty state, healthy badge, and creates an R11-F11 record", async () => {
    const result = {
      featureId: "R11-F11",
      tenantId: "tenant-alpha",
      degradedMode: false,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...result, records: [] }))
      .mockResolvedValueOnce(
        Response.json(
          {
            ...result,
            record: {
              id: "rec-f11-1",
              tenantId: "tenant-alpha",
              version: 1,
              payload: {
                schemaVersion: 1,
                serviceName: "api",
                traceId: "trace-f11-1",
                latencyMs: 250,
                sampleReason: "head_sampled",
              },
            },
          },
          { status: 201 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Batch3Workbench />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText("Refresh history"));
    await screen.findByText("No recorded observations.");
    expect(screen.getByTestId("health-badge").textContent).toBe("Healthy");
    fireEvent.change(screen.getByLabelText("Service"), {
      target: { value: "api" },
    });
    fireEvent.click(screen.getByText("Record observation"));
    await screen.findByText("trace-f11-1");
    expect(screen.getByText("Export usage")).toBeEnabled();
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v2/r11/telemetry-slo");
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST");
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

    render(
      <QueryClientProvider client={new QueryClient()}>
        <Batch3Workbench />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByText("Refresh history"));
    await waitFor(() => {
      expect(screen.getByTestId("health-badge").textContent).toBe(
        "Degraded Fallback Active",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /R11-F15/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Workspace access required",
      );
    });
  });
});
