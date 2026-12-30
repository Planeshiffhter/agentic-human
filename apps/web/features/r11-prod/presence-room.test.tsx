import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, it, vi, expect } from "vitest";
import { PresenceRoom } from "./presence-room";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("reads a split snapshot, hides expired cursors and clears denied rooms", async () => {
  const cursor = {
    id: "one",
    actorId: "Alice",
    cursorOffset: 9,
    statusLabel: "co-editing",
    expiresAt: Date.now() + 30000,
  };
  const ghost = { ...cursor, id: "old", actorId: "Bob", expiresAt: 1 };
  const encoder = new TextEncoder();
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(encoder.encode("event: snap"));
      c.enqueue(
        encoder.encode(
          "shot\ndata: " + JSON.stringify({ items: [cursor, ghost] }) + "\n\n",
        ),
      );
    },
    cancel,
  });
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response(stream, {
        headers: { "content-type": "text/event-stream" },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<PresenceRoom endpoint="/presence" />);
  await screen.findByText("Alice");
  expect(screen.queryByText("Bob")).toBeNull();
  fireEvent.change(screen.getByLabelText("Room or document ID"), {
    target: { value: "0f40ac64-8cbb-4304-a02e-c4670820a6e6" },
  });
  fireEvent.click(screen.getByText("Connect"));
  await screen.findByText("Room access required.");
  expect(screen.queryByText("Alice")).toBeNull();
  expect(transport.mock.calls[1]?.[0]).toBe(
    "/presence?roomId=doc-0f40ac64-8cbb-4304-a02e-c4670820a6e6",
  );
  expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
it("allows recovery after connection loss", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  render(<PresenceRoom endpoint="/presence" />);
  await screen.findByText(/Connection interrupted/);
  fireEvent.click(screen.getByText("Connect"));
  await screen.findByText("No active editors.");
});

it("recovers from two unavailable snapshots, and never retries an access denial", async () => {
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<PresenceRoom endpoint="/presence" />);
  await screen.findByText("Room access required.", {}, { timeout: 2000 });
  expect(request).toHaveBeenCalledTimes(3);
});
it("limits an outage to the first attempt and three retries", async () => {
  vi.useFakeTimers();
  try {
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(null, { status: 503 }));
    render(<PresenceRoom endpoint="/presence" />);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(request).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("alert").textContent).toMatch(/interrupted/);
  } finally {
    vi.useRealTimers();
  }
});
