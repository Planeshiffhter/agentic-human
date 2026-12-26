import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Batch1Workbench } from "./batch1-workbench";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("feature=R11-F04"),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("does not fetch missing routes even if a user visits the batch directly", () => {
  vi.stubEnv("R11_INSTALLED_IDS", "R11-F07");
  const fetch = vi.spyOn(globalThis, "fetch");
  render(<Batch1Workbench />);
  expect(screen.getByRole("status")).toHaveTextContent("No features in this batch are installed");
  expect(fetch).not.toHaveBeenCalled();
});

it("selects the requested installed tab and hides absent neighbors", async () => {
  vi.stubEnv("R11_INSTALLED_IDS", "R11-F02,R11-F04");
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ items: [] }));
  render(<Batch1Workbench />);
  await waitFor(() => expect(fetch.mock.calls[0]?.[0]).toBe("/api/v2/r11/execution-replay"));
  expect(screen.getByRole("button", { name: /Daemon Task Board/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /CRDT Sync Hub/ })).toBeNull();
});

it("falls back to the first installed tab for an unavailable selection", async () => {
  vi.stubEnv("R11_INSTALLED_IDS", "R11-F02");
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ items: [] }));
  render(<Batch1Workbench />);
  await waitFor(() => expect(fetch.mock.calls[0]?.[0]).toBe("/api/v2/r11/task-board"));
});
