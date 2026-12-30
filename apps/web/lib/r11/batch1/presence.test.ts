import { it, expect } from "vitest";
import { heartbeat, identity } from "./presence";
it("separates users and rooms with the same public session ID", () => {
  const id = identity("a", "room", "editor", "session");
  expect(
    new Set([
      id,
      identity("b", "room", "editor", "session"),
      identity("a", "other", "editor", "session"),
      identity("a", "room", "other", "session"),
    ]).size,
  ).toBe(4);
});
it("accepts bounded clocks and refuses spoofed identities", () => {
  const example = {
    roomId: "room-main",
    sessionId: "session",
    tick: 1,
    cursorOffset: 12,
    vectorClock: { session: 1 },
  };
  expect(heartbeat.safeParse(example).success).toBe(true);
  for (const invalid of [
    { actorId: "fake" },
    { cursorOffset: -1 },
    { tick: 0 },
    { sessionId: "constructor" },
    { vectorClock: { u: 1.5 } },
    { roomId: "../x" },
    { vectorClock: Object.fromEntries(Array.from({ length: 51 }, (_, i) => ["a" + i, i])) },
  ]) {
    expect(heartbeat.safeParse({ ...example, ...invalid }).success).toBe(false);
  }
});
