// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch5Workbench } from "./batch5-workbench";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "tenant-alpha" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "tenant-alpha" }));
const edge = { cache: "hit", metrics: { p95Ms: 2.5, samples: 8 } };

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
          edge,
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
            payload: { benchmarkName: "edge-bench-prod", reductionPercent: 60, cacheHitRatio: 100 },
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
          edge,
          degradedMode: false,
          latencyMs: 1.2,
          records: [
            {
              id: "rec-f21-1",
              tenantId: "tenant-alpha",
              idempotencyKey: "ui-f21-1",
              status: "target_met",
              payload: { benchmarkName: "edge-bench-prod", reductionPercent: 60, cacheHitRatio: 100 },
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

    fireEvent.change(screen.getByLabelText(/Record name/i), {
      target: { value: "edge-bench-prod" },
    });
    fireEvent.change(screen.getByLabelText(/Baseline P95/), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText(/Optimized P95/), { target: { value: "48" } });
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
          edge,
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

it("clears stale metrics on access loss and cancels unfinished reads", async () => {
  const record = { id: "first", tenantId: "tenant-alpha", status: "active", version: 2,
    payload: { benchmarkName: "private", reductionPercent: 60, cacheHitRatio: 90 } };
  const data = { tenantId: "tenant-alpha", featureId: "R11-F21", degradedMode: false, records: [record], edge };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => data })
    .mockResolvedValueOnce({ ok: false, status: 403 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...data, tenantId: "foreign" }) })
    .mockImplementationOnce(() => new Promise(() => {}));
  vi.stubGlobal("fetch", fetchMock);
  render(<Batch5Workbench />);
  expect(await screen.findByText("private")).toBeTruthy();
  fireEvent.click(screen.getByText("Refresh"));
  expect((await screen.findByRole("alert")).textContent).toContain("Access denied");
  expect(screen.queryByText("private")).toBeNull();
  fireEvent.click(screen.getByText("Refresh"));
  expect(await screen.findByText(/Unexpected workspace/)).toBeTruthy();
  fireEvent.click(screen.getByText("Refresh"));
  fireEvent.click(await screen.findByText("Cancel"));
  expect(fetchMock.mock.calls[3]![1].signal.aborted).toBe(true);
});

it("retries an interrupted flag assignment once per workspace and intent", async () => {
  const { getCurrentWsId } = await import("@multica/core/platform");
  const workspace = vi.spyOn(await import("@multica/core/platform"), "getCurrentWsId");
  const keys: string[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ records: [], tenantId: getCurrentWsId(), ...edge });
    keys.push(new Headers(init.headers).get("Idempotency-Key")!);
    if (keys.length === 1 || keys.length === 3) throw new Error("connection lost");
    if (keys.length === 4) return Response.json({ error: { message: "revoked" } }, { status: 403 });
    return Response.json({ record: { id: "assigned" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<Batch5Workbench />);
  fireEvent.click(screen.getByRole("button", { name: /R11-F25/i }));
  const submit = async () => fireEvent.click(await screen.findByRole("button", { name: /Create R11-F25/i }));
  await submit();
  await screen.findByText("connection lost");
  await submit();
  await screen.findByText(/Created R11-F25 record assigned/);
  await submit();
  await screen.findByText("connection lost");
  workspace.mockReturnValue("tenant-beta");
  await submit();
  await screen.findByText("revoked");
  await submit();
  await screen.findByText(/Created R11-F25 record assigned/);
  expect(keys[0]).toMatch(/^ui-f25-/);
  expect(keys[1]).toBe(keys[0]);
  expect(new Set(keys).size).toBe(4);
});
