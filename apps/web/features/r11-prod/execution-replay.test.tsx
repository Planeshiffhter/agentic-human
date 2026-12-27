import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExecutionReplay } from "./execution-replay";

const endpoint = "/api/v2/r11/execution-replay";
const event = {
  id: "evt", version: 1, auditChecksum: "c".repeat(64), prevChecksum: "GENESIS",
  createdAt: "2026-12-26T00:00:00Z",
  payloadJson: { runId: "build", stepSummary: "diagnosis", kind: "annotation" },
};
const empty = { schemaVersion: 1, items: [], next: null };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("rejects malformed history and clears the previous page after access is revoked", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ ...empty, items: [{}] }))
    .mockResolvedValueOnce(Response.json({ ...empty, items: [event] }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<ExecutionReplay endpoint={endpoint} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
  fireEvent.click(screen.getByText("Retry"));
  expect(await screen.findByText("diagnosis")).toBeVisible();
  expect(screen.queryByText("Delete")).toBeNull();
  fireEvent.click(screen.getByText("Refresh history"));
  expect(await screen.findByRole("alert")).toHaveTextContent("operator access");
  expect(screen.queryByText("diagnosis")).toBeNull();
});

it("retries a lost commit response with the original version and key", async () => {
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(empty))
    .mockRejectedValueOnce(new Error("response lost"))
    .mockResolvedValueOnce(Response.json({ ...empty, items: [event] }))
    .mockResolvedValueOnce(Response.json({ item: event }))
    .mockResolvedValueOnce(Response.json({ ...empty, items: [event] }));
  render(<ExecutionReplay endpoint={endpoint} />);
  await screen.findByText("No execution events yet.");
  fireEvent.change(screen.getByLabelText("Run ID"), { target: { value: "build" } });
  fireEvent.change(screen.getByLabelText("Annotation"), { target: { value: "diagnosis" } });
  fireEvent.click(screen.getByText("Append annotation"));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText("diagnosis");
  fireEvent.click(screen.getByText("Append annotation"));
  await screen.findByText("Annotation recorded.");
  const requests = fetch.mock.calls.map(([, init]) => init).filter((options) => options?.method === "POST");
  expect(requests).toHaveLength(2);
  expect(requests[1]?.body).toEqual(requests[0]?.body);
  const keys = requests.map((init) => new Headers(init?.headers).get("Idempotency-Key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

it("aborts the outstanding fetch when leaving the workspace", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
  const { unmount } = render(<ExecutionReplay endpoint={endpoint} />);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  unmount();
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
