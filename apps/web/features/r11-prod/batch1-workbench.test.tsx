import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch1Workbench } from "./batch1-workbench";

describe("Batch1Workbench interactive CRUD UI", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders empty state, degraded banner, and handles create/update/delete flows", async () => {
    let callCount = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") {
        callCount += 1;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({ items: [], degradedMode: true }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "item-1",
                tenantId: "tenant-1",
                status: "active",
                version: 1,
                auditChecksum: "abcdef1234567890abcdef1234567890",
                payloadJson: {},
                updatedAt: "2026-12-18T00:00:00Z",
              },
            ],
            degradedMode: false,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: method === "POST" ? 201 : 200,
        headers: { "content-type": "application/json" },
      });
    });

    vi.stubGlobal("fetch", fetchMock);
    render(<Batch1Workbench />);

    expect(await screen.findByText(/Degraded Fallback Active/i)).toBeInTheDocument();
    expect(screen.getByText(/No R11-F01 records found/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/Enter CRDT Sync Hub/i);
    fireEvent.change(input, { target: { value: "Primary Sync Doc" } });
    fireEvent.click(screen.getByRole("button", { name: /Create R11-F01/i }));

    expect(await screen.findByText(/Created R11-F01 record/i)).toBeInTheDocument();
    expect(await screen.findByText(/item-1/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Complete$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Updated item-1 to completed/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Delete$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Soft-deleted item-1/i)).toBeInTheDocument();
    });
  });

  it("displays fail-closed API error message when unauthenticated (401)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "Authentication required" } }),
          { status: 401, headers: { "content-type": "application/json" } }
        )
      )
    );
    render(<Batch1Workbench />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Authentication required");
  });
});
