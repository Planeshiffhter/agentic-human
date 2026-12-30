import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { RouterPanel } from "./router-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});
const record = {
  id: "one",
  version: 1,
  tenantId: "team",
  status: "routed",
  payload: {
    selectedModelId: "safe-model",
    responseText: "done",
    fallbackUsed: true,
    usage: { total_tokens: 4 },
    dlpFindingsCount: 1,
  },
};
const success = () => Response.json({ tenantId: "team", record });
it("retains the key across retries and clears a previous answer on permission loss", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<RouterPanel endpoint="/router" />);
  fireEvent.change(screen.getByLabelText("Prompt"), {
    target: { value: "approved" },
  });
  const submit = screen.getByText("Send prompt");
  fireEvent.click(submit);
  await screen.findByText(/No confirmation/);
  fireEvent.click(submit);
  await screen.findByText("done");
  const keys = fetcher.mock.calls.map(([, init]) =>
    new Headers(init?.headers).get("idempotency-key"),
  );
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
  expect(screen.getByLabelText("Prompt")).toHaveValue("");
  fireEvent.click(screen.getByText("Refresh history"));
  await screen.findByText(/access denied/);
  expect(screen.queryByText("done")).toBeNull();
});
it("isolates drafts and cancels in-flight requests on workspace change", () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => new Promise(() => {}));
  const view = render(<RouterPanel endpoint="/router" />);
  fireEvent.change(screen.getByLabelText("Prompt"), {
    target: { value: "hello" },
  });
  fireEvent.change(screen.getByLabelText("Protected fields"), {
    target: { value: "redact" },
  });
  fireEvent.click(screen.getByText("Send prompt"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  fireEvent.click(screen.getByText("Send prompt"));
  state.ws = "two";
  view.rerender(<RouterPanel endpoint="/router" />);
  expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Prompt")).toHaveValue("");
});
it("reports policy errors, conflicts and unavailable providers without reflecting upstream text", async () => {
  const f = vi.spyOn(globalThis, "fetch");
  for (const status of [400, 409, 503])
    f.mockResolvedValueOnce(new Response("sensitive", { status }));
  f.mockResolvedValueOnce(
    Response.json({ tenantId: "team", records: [record] }),
  )
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(success());
  render(<RouterPanel endpoint="/router" />);
  const refresh = screen.getByText("Refresh history");
  for (const message of [/blocked/, /changed/, /No confirmation/]) {
    fireEvent.click(refresh);
    await screen.findByText(message);
    expect(screen.queryByText("sensitive")).toBeNull();
  }
  fireEvent.click(refresh);
  await screen.findByText("done");
  fireEvent.click(screen.getByText("Mark reviewed"));
  await screen.findByText("done");
  fireEvent.click(screen.getByText("Delete response"));
  await screen.findByText("No visible responses.");
});
