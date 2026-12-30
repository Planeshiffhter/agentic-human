import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UsageDashboard } from "./usage-dashboard";

const tenantId = vi.hoisted(() => "18a2cd7e-33ac-4153-9f99-1f81435acf75");
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => tenantId }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => tenantId }));
const endpoint = "/api/v2/r11/bi-embed";
function show() {
  render(<QueryClientProvider client={new QueryClient()}><UsageDashboard endpoint={endpoint} /></QueryClientProvider>);
}
const issue = () => Response.json({
  record: { id: crypto.randomUUID(), tenantId, status: "minted", version: 1, viewerScope: "readonly",
    expiresAt: Math.floor(Date.now() / 1000) + 120 }, embedToken: "private-token",
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows only authorized aggregates and hides them after revocation", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(issue()).mockResolvedValueOnce(Response.json({
    dashboardId: "workspace-usage", tenantId, metrics: [{ featureId: "R11-F22", units: "19" }],
  })).mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetcher);
  show();
  fireEvent.click(screen.getByText("Open dashboard"));
  await screen.findByText("R11-F22");
  expect(screen.queryByText("Export JSON")).toBeNull();
  const [url, init] = fetcher.mock.calls[1]!;
  expect(url).toBe(endpoint);
  expect(init.headers.get("x-r37-session")).toBe("private-token");
  expect(document.body.textContent).not.toContain("private-token");
  fireEvent.click(screen.getByText("Refresh"));
  await screen.findByRole("alert");
  expect(screen.queryByText("R11-F22")).toBeNull();
});

it("retains retry identity on an outage and never displays a different workspace's report", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(issue())
    .mockResolvedValueOnce(Response.json({ dashboardId: "workspace-usage", tenantId: crypto.randomUUID(),
      metrics: [{ featureId: "foreign", units: "8" }] }));
  vi.stubGlobal("fetch", fetcher);
  show();
  fireEvent.click(screen.getByText("Open dashboard"));
  await screen.findByText(/Dashboard unavailable/);
  fireEvent.click(screen.getByText("Open dashboard"));
  await screen.findByText(/could not be verified/);
  expect(fetcher.mock.calls[0]![1].headers.get("idempotency-key")).toBe(fetcher.mock.calls[1]![1].headers.get("idempotency-key"));
  expect(screen.queryByText("foreign")).toBeNull();
});
