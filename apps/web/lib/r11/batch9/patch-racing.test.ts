import { it, expect } from "vitest";
import { evaluate } from "./patch-racing";
const make = () => ({
    schemaVersion: 1, priority: "P0", revision: "a".repeat(40), base: "a".repeat(40), path: "math.mjs",
    baseline: { outcome: "fail", passed: 0, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
    candidates: ["c","b","f"].map(c => ({ commit: c.repeat(40), diffLines: 2, outcome: "pass", passed: 1,
      tests: 1, testDigest: "e".repeat(64), sourceDigest: c.repeat(64) })),
  });

it("ignores completion order and refuses to select after a timeout", () => {
  const r = make();
  const first = evaluate(r);
  expect(first).toMatchObject({ status: "selected", payload: { winner: "b".repeat(40) } });
  r.candidates.reverse();
  expect(evaluate(r)).toEqual(first);
  r.candidates[0]!.outcome = "timeout";
  expect(evaluate(r)).toMatchObject({ status: "inconclusive", payload: { winner: null } });
});
it("rejects stale parents, modified tests, duplicate and fabricated passes", () => {
  const run = make();
  expect(evaluate({ ...run, base: "c".repeat(40) })).toMatchObject({ code: 409 });
  for (const change of [{ passed: 0 }, { testDigest: "f".repeat(64) }, { commit: "b".repeat(40) }]) {
    const data = make();
    Object.assign(data.candidates[0]!, change);
    expect(evaluate(data)).toMatchObject({ code: 400 });
  }
});
