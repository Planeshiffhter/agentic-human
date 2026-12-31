import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Multiplayer } from "./multiplayer";

const context = vi.hoisted(() => ({ ws: "18a2cd7e-33ac-4153-9f99-1f81435acf75", room: "98cfa529-b399-47fb-b4cd-80f4df890ce4" }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => context.ws }));
vi.mock("@multica/core/platform", () => ({ getCurrentWsId: () => context.ws }));
vi.mock("@multica/core/paths", () => ({ useWorkspacePaths: () => ({ docDetail: (id: string) => "/docs/" + id }) }));
vi.mock("@multica/core/docs", () => ({
  docTreeOptions: (id: string) => ({ queryKey: ["tree", id], queryFn: async () => ({ docs: [{ id: context.room, title: "Design" }] }) }),
}));
const endpoint = "/api/v2/r11/crdt-multiplayer";
const row = {
  id: crypto.randomUUID(), version: 1, status: "saved", tenantId: context.ws,
  payload: { roomId: context.room, revision: 9, stateSha256: "a".repeat(64) },
};
const list = (records: typeof row[]) => Response.json({ roomId: context.room, tenantId: context.ws, records });
function show() {
  return render(<QueryClientProvider client={new QueryClient()}>
    <Multiplayer endpoint={endpoint} />
  </QueryClientProvider>);
}
async function select() {
  fireEvent.change(await screen.findByRole("combobox"), { target: { value: context.room } });
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.cookie = "multica_csrf_session=; Max-Age=0"; });

it("uses the real document, keeps the key on failed saves and drops data after denial", async () => {
  document.cookie = "multica_csrf_session=csrf";
  const fetcher = vi.fn().mockResolvedValueOnce(list([])).mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ record: row })).mockResolvedValueOnce(list([row]))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetcher);
  show();
  await select();
  await screen.findByText(/No snapshots/);
  expect(screen.getByRole("link").getAttribute("href")).toBe("/docs/" + context.room);
  fireEvent.click(screen.getByText("Save snapshot"));
  await screen.findByText(/Connection lost/);
  fireEvent.click(screen.getByText("Save snapshot"));
  await screen.findByText(/Revision 9/);
  const first = fetcher.mock.calls[1]![1];
  expect(JSON.parse(first.body)).toEqual({ schemaVersion: 1, roomId: context.room });
  expect(first.headers.get("x-csrf-token")).toBe("csrf");
  expect(first.headers.get("idempotency-key")).toBeTruthy();
  expect(first.headers.get("idempotency-key")).toBe(fetcher.mock.calls[2]![1].headers.get("idempotency-key"));
  fireEvent.click(screen.getByText("Reconnect"));
  await screen.findByText("Document access denied.");
  expect(screen.queryByText(/Revision 9/)).toBeNull();
});

it("rejects a foreign receipt and malformed records", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(list([{ ...row, tenantId: crypto.randomUUID() }]))
    .mockResolvedValueOnce(Response.json({ records: ["bad"] })));
  show();
  await select();
  await screen.findByText(/Could not verify/);
  fireEvent.click(screen.getByText("Reconnect"));
  await screen.findByText(/Could not verify/);
  expect(screen.queryByText(/Revision 9/)).toBeNull();
});

it("aborts an in-flight read when the workspace changes", async () => {
  const fetcher = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetcher);
  const previous = context.ws;
  const ui = show();
  try {
    await select();
    await screen.findByText(/Checking the server/);
    const options = vi.mocked(fetch).mock.calls[0]![1];
    context.ws = crypto.randomUUID();
    ui.rerender(<QueryClientProvider client={new QueryClient()}><Multiplayer endpoint={endpoint} /></QueryClientProvider>);
    await screen.findByRole("combobox");
    expect(options?.signal?.aborted).toBe(true);
    expect(screen.queryByText("Save snapshot")).toBeNull();
  } finally {
    context.ws = previous;
  }
});
