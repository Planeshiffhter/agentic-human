import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BuildCache } from "./build-cache";

vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "workspace-a" }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => "workspace-a" }));
const record = {
  id: "88888888-9999-4444-aaaa-111111111111", version: 1, status: "verified",
  payload: { size: 3, inputDigest: "a".repeat(64), expectedContentHash: "b".repeat(64),
    toolchain: "cargo", toolchainVersion: "1.88", target: "linux-arm64" },
};
const endpoint = "/api/v2/r11/build-cache";
function show() {
  render(<QueryClientProvider client={new QueryClient()}>
    <BuildCache endpoint={endpoint} />
  </QueryClientProvider>);
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("rejects malformed lists and clears the current entries after a role change", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ records: [{}] }))
    .mockResolvedValueOnce(Response.json({ records: [record] }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText(/cargo 1.88/);
  fireEvent.click(screen.getByText("Refresh cache"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Access denied");
  expect(screen.queryByText(/cargo 1.88/)).toBeNull();
});

it("blocks a truncated response before the browser download and allows recovery", async () => {
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ records: [record] }))
    .mockResolvedValueOnce(new Response("x"))
    .mockResolvedValueOnce(Response.json({ records: [] }));
  show();
  fireEvent.click(await screen.findByText("Verify and download"));
  expect(await screen.findByRole("alert")).toHaveTextContent("No file was saved");
  expect(fetch.mock.calls[1]?.[0]).toContain("toolchainVersion=1.88");
  fireEvent.click(screen.getByText("Refresh cache"));
  await screen.findByText("No artifacts yet.");
});

it("cancels an in-flight mutation and reloads before the next change", async () => {
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ records: [record] }))
    .mockImplementationOnce((_, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Canceled", "AbortError")));
    }))
    .mockResolvedValueOnce(Response.json({ records: [{ ...record, status: "invalidated", version: 2 }] }));
  show();
  fireEvent.click(await screen.findByText("Invalidate"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByText("Cancel"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Canceled");
  fireEvent.click(screen.getByText("Refresh cache"));
  await screen.findByText("Restore");
  expect(screen.getByText("Verify and download")).toBeDisabled();
});
