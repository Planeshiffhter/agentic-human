import assert from "node:assert/strict";
import { test } from "node:test";
import { checks, fixture } from "./r11-trial-fixture.mjs";
import { benchmark } from "./r11-swebench-eval.mjs";

test("reproduces a Git regression, compares two predictions and refuses contamination", async t => {
  const { repo, path, tests, revision: base, commit } = fixture(t, "export const add = (a,b) => a-b;", checks);
  const [solution, a, b] = ["a+b", "b+a", "a*b"].map(s => commit("export const add = (a,b) => " + s + ";", base));
  const manifest = { corpus: "math", version: 1, cutoff: 1, models: ["a","b"],
    cases: [{ id: "one", base, solution, path, tests, predictions: [a,b] }] };
  const run = () => benchmark(repo, solution, manifest);
  const report = await run();
  assert.deepEqual(report.examples[0].runs.map(r => r.outcome), ["pass", "fail"]);
  assert.deepEqual(await run(), report);
  manifest.cutoff = report.examples[0].timestamp;
  await assert.rejects(run(), /cutoff/);
  manifest.cutoff = 1;
  manifest.cases[0].predictions[0] = solution;
  await assert.rejects(run(), /Contaminated/);
});