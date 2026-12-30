import { cleanup, screen, render, fireEvent } from "@testing-library/react";
import { vi, it, expect, afterEach } from "vitest";
import { ArchivePanel } from "./archive-panel";
const state = vi.hoisted(() => ({ ws: "team" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => state.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => state.ws }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.ws = "team";
});

const mount = () => render(<ArchivePanel endpoint="/api" />);
const start = () => {
  fireEvent.change(screen.getByLabelText("Month"), {
    target: { value: "test" },
  });
  fireEvent.click(screen.getByText("Request backup"));
};
const row = {
  tenantId: "team",
  id: "one",
  version: 1,
  status: "planned",
  payload: {
    periodMonth: "test",
    retentionDays: 90,
    physicalPartition: "activity_p009_2024_10",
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
  fireEvent.click(screen.getByText("Request backup"));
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
  view.rerender(<ArchivePanel endpoint="/api" />);
  expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText("Month")).toHaveValue("");
});
it("cancels the requested version and shows a verified restore receipt", async () => {
  const f = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        record: { ...row, status: "cancelled", version: 2 },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        tenantId: "team",
        records: [
          {
            ...row,
            status: "archived",
            version: 3,
            payload: {
              ...row.payload,
              checksum: "digest",
              count: 7,
              verifiedAt: "2026-01-01",
            },
          },
        ],
      }),
    );
  mount();
  fireEvent.change(screen.getByLabelText("Local retention in days"), {
    target: { value: "45" },
  });
  start();
  fireEvent.click(await screen.findByText("Cancel backup"));
  await screen.findByText("cancelled");
  expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({
    periodMonth: "test",
    tableName: "activity_log",
    retentionDays: 45,
  });
  expect(JSON.parse(String(f.mock.calls[1]?.[1]?.body))).toEqual({
    schemaVersion: 1,
    id: "one",
    expectedVersion: 1,
    action: "cancel",
  });
  fireEvent.click(screen.getByText("Refresh history"));
  await screen.findByText("digest");
  expect(screen.getByText(/7 rows/)).toBeVisible();
  expect(screen.queryByText("Cancel backup")).toBeNull();
});
