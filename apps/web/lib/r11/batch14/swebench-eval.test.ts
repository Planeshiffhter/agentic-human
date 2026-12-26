import { it, expect } from "vitest";
import { evaluate } from "./swebench-eval";

it("rejects leakage and derives repeatable model scores without counting incomplete tests", () => {
  const data = {
    schemaVersion: 1, revision: "a".repeat(40), snapshot: "a".repeat(40), manifestDigest: "f".repeat(64),
    corpus: "math", version: 1, cutoff: 1640000000, models: ["model1","model2"],
    examples: [{ id: "add", path: "math.mjs", base: "b".repeat(40), solution: "c".repeat(40), timestamp: 1690000000,
      before: { outcome: "fail", passed: 0, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
      reference: { outcome: "pass", passed: 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: "b".repeat(64) },
      runs: ["d","e"].map((c,i) => ({ commit: c.repeat(40), model: "model"+(i+1), outcome: i ? "fail" : "pass",
        passed: i ? 0 : 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: c.repeat(64) })) }],
  };
  expect(evaluate(data)).toMatchObject({ status: "scored", payload: { scores: [{ score: 1 }, { score: 0 }] } });
  expect(evaluate({ ...data, revision: "f".repeat(40) })).toMatchObject({ code: 409 });
  const item = data.examples[0]!;
  expect(evaluate({ ...data, cutoff: item.timestamp })).toMatchObject({ error: "CONTAMINATED_CORPUS" });
  item.runs[0]!.outcome = "timeout";
  expect(evaluate(data)).toMatchObject({ status: "inconclusive", payload: { scores: [{ score: null }, { score: 0 }] } });
  item.runs[0]!.commit = item.solution;
  expect(evaluate(data)).toMatchObject({ error: "CONTAMINATED_CORPUS" });
});
