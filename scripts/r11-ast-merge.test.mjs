import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, checks } from "./r11-trial-fixture.mjs";
import { combine, merge } from "./r11-ast-merge.mjs";

test("merges two Git descendants, preserves comments and only emits tested output", async t => {
  const source = (op, n) => "export function add(a,b){ return a" + op + "b; }\n// retain\nexport const n=" + n + ";";
  const { repo, path, tests, revision, commit } = fixture(t, source("-", 1), checks);
  const left = commit(source("+", 1), revision), right = commit(source("-", 2), revision);
  const run = a => merge(repo, revision, a, right, path, tests);
  const good = await run(left);
  assert.equal(good.text, source("+", 2) + "\n");
  assert.equal(good.report.run.outcome, "pass");
  const broken = await run(commit(source("*", 1), revision));
  assert.equal(broken.text, undefined);
  assert.equal(broken.report.run.outcome, "fail");
  const dispute = await run(commit(source("-", 3), revision));
  assert.deepEqual(dispute.report.conflicts, ["n"]);
  assert.equal(dispute.report.run, null);
  assert.deepEqual(combine("const a=1;", "let b=1;", "let a=1;").conflicts, ["#structure"]);
});