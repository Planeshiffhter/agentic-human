import { expect, it } from "vitest";
import { evaluate } from "./ast-merge";
const report = {
    schemaVersion: 1, revision: "a".repeat(40), base: "b".repeat(40), left: "a".repeat(40), right: "c".repeat(40),
    path: "math.mjs", testDigest: "d".repeat(64), inputs: ["a","b","c"].map(x => x.repeat(64)),
    conflicts: [] as string[], run: { outcome: "pass", passed: 1, tests: 1, sourceDigest: "e".repeat(64),
      testDigest: "d".repeat(64) },
  };

it("never accepts a partial result or missing rerun", () => {
  expect(evaluate(report)).toMatchObject({ status: "tested", payload: { acceptedDigest: report.run.sourceDigest } });
  expect(evaluate({ ...report, run: null })).toMatchObject({ code: 400 });
  expect(evaluate({ ...report, revision: report.right })).toMatchObject({ code: 409 });
  expect(evaluate({ ...report, conflicts: ["add"] })).toMatchObject({ code: 400 });
  expect(evaluate({ ...report, run: null, conflicts: ["add"] })).toMatchObject({ status: "review", payload: { acceptedDigest: null } });
  expect(evaluate({ ...report, run: { ...report.run, outcome: "timeout" } })).toMatchObject({ status: "inconclusive", payload: { acceptedDigest: null } });
});
