// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { setCurrentWorkspace } from "@multica/core/platform";
import { afterEach, expect, it, vi } from "vitest";
import { IsolationPanel } from "./isolation-panel";

afterEach(() => {
  cleanup();
  setCurrentWorkspace(null, null);
  vi.unstubAllGlobals();
});
const row = (tenantId: string) => ({
  id: tenantId,
  tenantId,
  payload: {
    isolateName: "private-" + tenantId,
    capabilities: ["tenant:export"],
  },
  version: 1,
  status: "isolated",
});
const list = (tenantId: string) =>
  Response.json({ tenantId, records: [row(tenantId)] });
const panel = <IsolationPanel endpoint="/api/v2/r11/workspace-isolation" />;

it("aborts an old request and ignores its result even when a workspace UUID resolves under the same slug", async () => {
  setCurrentWorkspace("fixed", "a");
  let finish!: (value: Response) => void;
  const fetcher = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(list("b"));
  vi.stubGlobal("fetch", fetcher);
  render(panel);
  await act(async () => setCurrentWorkspace("fixed", "b"));
  expect(await screen.findByText("private-b")).toBeTruthy();
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true);
  expect(fetcher.mock.calls[1]![1].headers.get("x-workspace-id")).toBe("b");
  await act(async () => finish(list("a")));
  expect(screen.queryByText("private-a")).toBeNull();
  expect(screen.getByText("private-b")).toBeTruthy();
  await act(async () => setCurrentWorkspace(null, null));
  expect(screen.queryByText("private-b")).toBeNull();
});
it("rejects mixed-tenant rows and clears revoked state", async () => {
  setCurrentWorkspace("one", "a");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(list("a"))
      .mockResolvedValueOnce(
        Response.json({ tenantId: "a", records: [row("b")] }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  );
  render(panel);
  await screen.findByText("private-a");
  fireEvent.click(screen.getByText("Refresh"));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /Invalid workspace/,
  );
  expect(screen.queryByText(/private-/)).toBeNull();
  fireEvent.click(screen.getByText("Refresh"));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /Access denied/,
  );
});
it("retains the same creation key after a lost reply and clears it on success", async () => {
  setCurrentWorkspace("one", "a");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(list("a"))
    .mockRejectedValueOnce(new Error("Lost reply"))
    .mockResolvedValueOnce(Response.json({ tenantId: "a" }))
    .mockResolvedValueOnce(list("a"));
  vi.stubGlobal("fetch", fetcher);
  render(panel);
  await screen.findByText("private-a");
  fireEvent.change(screen.getByLabelText("Isolate name"), {
    target: { value: "Test" },
  });
  fireEvent.click(screen.getByText("Create isolate"));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Create isolate"));
  await screen.findByText("Workspace isolate saved.");
  const key = fetcher.mock.calls[1]![1].headers.get("Idempotency-Key");
  expect(key).toBeTruthy();
  expect(fetcher.mock.calls[2]![1].headers.get("Idempotency-Key")).toBe(key);
  expect(
    (screen.getByLabelText("Isolate name") as HTMLInputElement).value,
  ).toBe("");
});
