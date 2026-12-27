import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch14Workbench } from "./batch14-workbench";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "tenant-1" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "tenant-1" }));

describe("Batch14Workbench (R11-F66..F70)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders empty state, creates a record, switches tabs, and surfaces degraded errors", async () => {
    const createdRecord = {
      id: "88888888-9999-4444-aaaa-111111111111",
      tenantId: "tenant-1",
      idempotencyKey: "f66-idem-1",
      status: "proved",
      payloadJson: {
        tenantId: "tenant-1", solver: "bounded-integer-v1", verdict: "proved",
        contract: { repoSlug: "org/ledger", prNumber: 8, revision: "c".repeat(40) },
        counterexample: null, proofArtifactSha256: "e".repeat(64), cases: 5, qualifying: 5, checks: 5,
      },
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

    render(<QueryClientProvider client={new QueryClient()}><Batch14Workbench /></QueryClientProvider>);

    expect(
      await screen.findByText(/No verification results yet/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Check invariants/i }));

    await waitFor(() => {
      expect(screen.getByText(/Proved within bounds/i)).toBeTruthy();
    });
    expect(screen.getByText(/Proof SHA-256/)).toBeVisible();
    expect(screen.getByText("Save receipt")).toHaveAttribute("download", createdRecord.id + ".json");
    expect(screen.queryByText("Complete")).toBeNull();

    fireEvent.click(
      screen.getByRole("tab", { name: /R11-F67: Continuous SWE-Bench Eval Harness/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Workspace access required"
      );
    });
    expect(screen.getByTestId("batch14-health-badge").textContent).toBe(
      "Degraded"
    );
  });
});
