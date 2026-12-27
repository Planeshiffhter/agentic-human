import { expect, it } from "vitest";
import { evaluate } from "./mutation-gate";
const make = () => ({
    schemaVersion: 1, revision: "a".repeat(40), head: "a".repeat(40), base: "b".repeat(40), path: "math.mjs",
    baseline: { outcome: "pass", passed: 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
    mutants: [{ line: 2, column: 9, from: "+", to: "-", outcome: "fail", tests: 1, passed: 0,
      testDigest: "e".repeat(64), sourceDigest: "b".repeat(64) }],
  });

it("retains survivors, rejects duplicated evidence and never passes timeouts", () => {
  const r = make();
  expect(evaluate(r)).toMatchObject({ status: "passed", payload: { score: 1 } });
  const first = r.mutants[0]!;
  r.mutants.push({ ...first });
  expect(evaluate(r)).toMatchObject({ code: 400 });
  r.mutants.pop();
  first.outcome = "timeout";
  expect(evaluate(r)).toMatchObject({ status: "inconclusive", payload: { score: null, gatePassed: false } });
  first.outcome = "pass";
  first.passed = 1;
  expect(evaluate(r)).toMatchObject({ status: "failed", payload: { score: 0, survivors: [{ line: 2, column: 9 }] } });
  first.testDigest = "a".repeat(64);
  expect(evaluate(r)).toMatchObject({ code: 400 });
  expect(evaluate({ ...make(), mutants: [] })).toMatchObject({ code: 400 });
  expect(evaluate({ ...make(), revision: r.base })).toMatchObject({ code: 409 });
});
