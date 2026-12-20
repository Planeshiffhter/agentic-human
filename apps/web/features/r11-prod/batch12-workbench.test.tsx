import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch12Workbench } from "./batch12-workbench";

vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceSlug: "acme" }),
  usePathname: () => "/acme/r11-prod/batch12",
}));

describe("Batch12Workbench (R11-F56..F60)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders empty state, creates a record, switches tabs, and surfaces degraded errors", async () => {
    const createdRecord = {
      id: "rec-f56-1",
      tenantId: "tenant-1",
      idempotencyKey: "f56-idem-1",
      status: "active",
      payloadJson: { sandboxId: "sbx-prod-01", unapprovedBlockRatePct: 100 },
      auditChecksum: "a".repeat(64),
      version: 1,
      createdAt: "2026-12-19T00:00:00Z",
      updatedAt: "2026-12-19T00:00:00Z",
    };

    let created = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v2/r11/sovereign-k8s")) {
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

    render(<Batch12Workbench />);

    expect(
      await screen.findByText(/No records persisted yet for R11-F56/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Create R11-F56 Record/i }));

    await waitFor(() => {
      expect(screen.getByText(/Saved R11-F56 record rec-f56-1/i)).toBeTruthy();
    });
    expect(screen.getByText(/rec-f56-1 · v1 · active/i)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("tab", { name: /R11-F57: Air-Gapped Sovereign K8s Runner/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Authentication required"
      );
    });
    expect(screen.getByTestId("batch12-health-badge").textContent).toBe(
      "Degraded"
    );
  });
});
