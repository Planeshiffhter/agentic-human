import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch14Workbench } from "./batch14-workbench";

vi.mock("next/navigation", () => ({
  useParams: () => ({ workspaceSlug: "acme" }),
  usePathname: () => "/acme/r11-prod/batch14",
}));

describe("Batch14Workbench (R11-F66..F70)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders empty state, creates a record, switches tabs, and surfaces degraded errors", async () => {
    const createdRecord = {
      id: "rec-f66-1",
      tenantId: "tenant-1",
      idempotencyKey: "f66-idem-1",
      status: "completed",
      payloadJson: { solver: "z3", invariantViolations: 0 },
      auditChecksum: "a".repeat(64),
      version: 1,
      createdAt: "2026-12-19T00:00:00Z",
      updatedAt: "2026-12-19T00:00:00Z",
    };

    let created = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v2/r11/swebench-eval")) {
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

    render(<Batch14Workbench />);

    expect(
      await screen.findByText(/No records persisted yet for R11-F66/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Create R11-F66 Record/i }));

    await waitFor(() => {
      expect(screen.getByText(/Saved R11-F66 record rec-f66-1/i)).toBeTruthy();
    });
    expect(screen.getByText(/rec-f66-1 · v1 · completed/i)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("tab", { name: /R11-F67: Continuous SWE-Bench Eval Harness/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Authentication required"
      );
    });
    expect(screen.getByTestId("batch14-health-badge").textContent).toBe(
      "Degraded"
    );
  });
});
