import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { TelemetryPanel } from "./telemetry-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});
const sample = {
  id: "obs",
  version: 1,
  tenantId: "team",
  payload: {
    traceId: "trace-a",
    serviceName: "checkout",
    latencyMs: 950,
    sampleReason: "tail_error",
    schemaVersion: 1,
    metricsSent: false,
    sampled: true,
    exported: false,
  },
};
const ok = (version = 1) =>
  Response.json({
    tenantId: "team",
    record: {
      ...sample,
      version,
      payload: {
        ...sample.payload,
        metricsSent: version > 1,
        exported: version > 2,
      },
    },
  });
const mount = () => render(<TelemetryPanel endpoint="/observations" />);
const select = () => {
  fireEvent.change(screen.getByLabelText("Service"), {
    target: { value: "checkout" },
  });
  fireEvent.change(screen.getByLabelText("Latency (ms)"), {
    target: { value: "950" },
  });
  fireEvent.click(screen.getByLabelText("Error"));
};
it("preserves the observation across a lost response and retries only the pending sink", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(ok(2))
    .mockResolvedValueOnce(ok(3));
  mount();
  select();
  const submit = screen.getByText("Record observation");
  fireEvent.click(submit);
  await screen.findByText(/No confirmation/);
  fireEvent.click(submit);
  await screen.findByText("trace-a");
  const key = (index: number) =>
    new Headers(f.mock.calls[index]?.[1]?.headers).get("idempotency-key");
  expect(key(0)).toBeTruthy();
  expect(key(0)).toBe(key(1));
  expect(f.mock.calls[0]?.[1]?.body).toBe(f.mock.calls[1]?.[1]?.body);
  expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toMatchObject({
    serviceName: "checkout",
    latencyMs: 950,
    isError: true,
  });
  fireEvent.click(screen.getByText("Export usage"));
  await screen.findByText(/Export not confirmed/);
  fireEvent.click(screen.getByText("Export usage"));
  fireEvent.click(await screen.findByText("Export trace"));
  await screen.findByText("Delivery confirmed");
  expect(
    f.mock.calls
      .slice(2)
      .map(([, init]) => JSON.parse(String(init?.body)).sink),
  ).toEqual(["metrics", "metrics", "traces"]);
});
it("drops stale results and clears a removed member's history", async () => {
  const f = vi.spyOn(globalThis, "fetch");
  for (const status of [409, 400, 503])
    f.mockResolvedValueOnce(new Response("private", { status }));
  f.mockResolvedValueOnce(
    Response.json({ tenantId: "team", records: [sample] }),
  ).mockResolvedValueOnce(new Response(null, { status: 403 }));
  mount();
  const refresh = screen.getByText("Refresh history");
  for (const message of [
    /Window changed/,
    /Check service/,
    /Request unavailable/,
  ]) {
    fireEvent.click(refresh);
    await screen.findByText(message);
    expect(screen.queryByText("private")).toBeNull();
  }
  fireEvent.click(refresh);
  await screen.findByText("trace-a");
  fireEvent.click(refresh);
  await screen.findByText(/Access denied/);
  expect(screen.queryByText("trace-a")).toBeNull();
});
it("cancels in-flight requests and isolates workspace drafts", () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => new Promise(() => {}));
  const view = mount();
  select();
  fireEvent.click(screen.getByText("Record observation"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  fireEvent.click(screen.getByText("Record observation"));
  state.ws = "two";
  view.rerender(<TelemetryPanel endpoint="/observations" />);
  expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Service")).toHaveValue("");
});
