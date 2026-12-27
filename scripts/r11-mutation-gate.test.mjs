import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, checks } from "./r11-trial-fixture.mjs";
import { mutate } from "./r11-mutation-gate.mjs";

test("mutates only changed operators, reuses the real suite and records a survivor", async t => {
  const prefix = "export const unchanged = (x,y) => x*y;\n";
  const { repo, revision: base, path, tests, commit } = fixture(t, prefix + "export const add = (a,b) => a-b;", checks);
  const revision = commit(prefix + "export const add = (a,b) => a+b;\nexport const boundary = n => n<3;");
  const report = await mutate(repo, base, revision, path, tests);
  assert.deepEqual(report.mutants.map(m => [m.line, m.from, m.outcome]), [[2, "+", "fail"], [3, "<", "pass"]]);
  await assert.rejects(mutate(repo, revision, revision, path, tests), /no changed/);
  const broken = commit("export const add = (a,b) => a*b;", base);
  await assert.rejects(mutate(repo, base, broken, path, tests), /must pass/);
});
