import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { ImportPanel } from "./import-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});

const mount = () => render(<ImportPanel endpoint="/api" />);
const start = () => {
  fireEvent.click(screen.getByText("Launch template"));
  fireEvent.change(screen.getByLabelText("Source name"), {
    target: { value: "test" },
  });
  fireEvent.click(screen.getByText("Preview import"));
};
const row = {
  tenantId: "team",
  id: "one",
  version: 1,
  status: "preview",
  payload: {
    sourceId: "test",
    templateName: "Launch",
    cursor: 0,
    total: 3,
    invalidRows: [],
    results: [],
    importedItemCount: 0,
    duplicates: 0,
    failed: 0,
    progressPercent: 0,
  },
};
const ok = () => Response.json({ tenantId: "team", record: row });
it("retries the same operation and discards history on permission loss", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce(ok());
  for (const status of [400, 409, 503, 403])
    f.mockResolvedValueOnce(new Response("private", { status }));
  mount();
  start();
  await screen.findByText(/No confirmation/);
  fireEvent.click(screen.getByText("Preview import"));
  await screen.findByText("test");
  const keys = f.mock.calls
    .slice(0, 2)
    .map(([, init]) => new Headers(init?.headers).get("idempotency-key"));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  for (const message of [
    /Check the supplied/,
    /changed or expired/,
    /Service unavailable/,
    /Access denied/,
  ]) {
    fireEvent.click(screen.getByText("Refresh history"));
    await screen.findByText(message);
    expect(screen.queryByText("private")).toBeNull();
  }
  expect(screen.queryByText("test")).toBeNull();
});
it("cancels requests and clears drafts on workspace change", () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => new Promise(() => {}));
  const view = mount();
  start();
  fireEvent.click(screen.getByText("Cancel"));
  expect(f.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  start();
  state.ws = "other";
  view.rerender(<ImportPanel endpoint="/api" />);
  expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Source name")).toHaveValue("");
});
it("previews an editable template, resumes the server version and cancels only remaining rows", async () => {
  const item = {
    ...row,
    version: 2,
    status: "in_progress",
    payload: {
      ...row.payload,
      invalidRows: [2],
      results: [
        { row: 1, externalId: "B", issueId: "uuid", outcome: "created" },
      ],
      cursor: 1,
      importedItemCount: 1,
      progressPercent: 33,
    },
  };
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(Response.json({ tenantId: "team", record: item }))
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        record: { ...item, status: "cancelled", version: 3 },
      }),
    );
  mount();
  fireEvent.click(screen.getByText("Bug triage template"));
  expect(
    (screen.getByLabelText("Issue data") as HTMLTextAreaElement).value,
  ).toContain("Reproduce the issue");
  start();
  await screen.findByText("Import first batch");
  expect(screen.getByLabelText("Issue data")).toHaveValue("");
  fireEvent.click(screen.getByText("Import first batch"));
  await screen.findByText("Resume import");
  expect(screen.getByText(/Check rows 2/)).toBeVisible();
  fireEvent.click(screen.getByText("Cancel remaining rows"));
  await screen.findByText("cancelled");
  expect(JSON.parse(String(f.mock.calls[2]?.[1]?.body))).toEqual({
    schemaVersion: 1,
    id: "one",
    expectedVersion: 2,
    action: "cancel",
  });
  expect(screen.queryByText("Resume import")).toBeNull();
});
