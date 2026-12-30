import * as Y from "yjs";
import { afterEach, expect, it, vi } from "vitest";
import { caretOffset, publishPresence } from "./doc-presence";

function setup() {
  const doc = new Y.Doc(),
    root = doc.getXmlFragment("live");
  const paragraph = new Y.XmlElement("p");
  const left = new Y.XmlText("private"),
    right = new Y.XmlText("draft");
  root.insert(0, [paragraph]);
  paragraph.insert(0, [left, right]);
  const head = Y.createRelativePositionFromTypeIndex(right, 2);
  const unsubscribe = vi.fn();
  const source = {
    ydoc: doc,
    watchAwareness: vi.fn(() => unsubscribe),
    provider: {
      awareness: {
        getLocalState: () => ({ cursor: { head }, name: "private" }),
      },
    },
  };
  return { source, root, head, unsubscribe };
}
afterEach(() => {
  vi.useRealTimers();
  document.cookie="multica_csrf_session=; max-age=0; path=/";
  vi.restoreAllMocks();
});
it("binds the local caret to the right document, heartbeats and leaves in order", async () => {
  vi.useFakeTimers();
  document.cookie = "multica_csrf_session=proof; path=/";
  const { source, root, head, unsubscribe } = setup();
  expect(caretOffset(source.ydoc, root, head)).toBe(9);
  expect(
    caretOffset(source.ydoc, source.ydoc.getXmlFragment("other"), head),
  ).toBeNull();
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json({}));
  const leave = publishPresence(source, root, "123", "workspace");
  await vi.advanceTimersByTimeAsync(10500);
  leave();
  await vi.advanceTimersByTimeAsync(20000);
  expect(unsubscribe).toHaveBeenCalledOnce();
  const calls = transport.mock.calls.map(([, request]) => request!);
  expect(calls.map((x) => x.method)).toEqual(["POST", "POST", "DELETE"]);
  expect(new Headers(calls[0]!.headers).get("x-workspace-id")).toBe(
    "workspace",
  );
  expect(calls.map(x => new Headers(x.headers).get("x-csrf-token"))).toEqual(["proof","proof","proof"]);
  const data = calls.map((x) => JSON.parse(String(x.body)));
  expect(data[0]).toMatchObject({
    roomId: "doc-123",
    cursorOffset: 9,
    tick: 1,
  });
  expect(data[1].sessionId).toBe(data[0].sessionId);
  expect(data[2]).toEqual({
    sessionId: data[0].sessionId,
    roomId: "doc-123",
    tick: 3,
  });
  expect(JSON.stringify(data)).not.toMatch(/draft|private/);
});
it("stops publishing on revoked access", async () => {
  vi.useFakeTimers();
  const { source, root } = setup();
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(null, { status: 403 }));
  const leave = publishPresence(source, root, "123", "workspace");
  await vi.advanceTimersByTimeAsync(35000);
  leave();
  expect(transport).toHaveBeenCalledOnce();
});
