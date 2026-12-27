import assert from "node:assert/strict";
import { test } from "node:test";
import { checks, fixture } from "./r11-trial-fixture.mjs";
import { race } from "./r11-patch-racing.mjs";
import { suite, trial } from "./r11-trial.mjs";

test("runs three scoped candidate commits against the same pinned failing test", async t => {
  const { repo, revision, path, tests, commit } = fixture(t, "export const add = (a,b) => a-b;", checks);
  const commits = ["a+b", "b+a", "a*b"].map(s => commit("export const add = (a,b) => " + s + ";", revision));
  const run = ids => race(repo, revision, path, tests, ids);
  const report = await run(commits);
  assert.equal(report.baseline.outcome, "fail");
  assert.deepEqual(report.candidates.map(c => c.outcome), ["pass", "pass", "fail"]);
  assert.equal(new Set(report.candidates.map(c => c.testDigest)).size, 1);
  await assert.rejects(run([...commits.slice(0, 2), revision]), /only the named module/);
  await assert.rejects(run(commits.slice(0, 2)), /Three/);
  const spec = suite(repo, revision, path, tests);
  // A missing named export fails module linking before a top-level loop can run.
  // Keep this distinct from a test that genuinely never returns.
  const unlinked = await trial(spec, "export const unrelated = 0;");
  assert.equal(unlinked.outcome, "invalid");
  const timed = await trial(spec, "export function add() { while (true) {} }", 1000);
  assert.equal(timed.outcome, "timeout");
});