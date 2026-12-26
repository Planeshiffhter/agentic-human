import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { graphSnapshot } from "./r11-git-symbols.mjs";

test("indexes two real commits, follows import aliases and ignores uncommitted edits", t => {
  const cwd = mkdtempSync(join(tmpdir(), "r11-graph-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  git("init", "-q");
  function commit(name) {
    writeFileSync(join(cwd, "ledger.ts"), "export function " + name + "() { return 3 }");
    writeFileSync(join(cwd, "worker.ts"), 'import { ' + name + ' as run } from "./ledger"; export const work = () => run();');
    git("add", ".");
    git("commit", "-qm", "index " + name);
    return graphSnapshot(cwd, "org/project", "HEAD", 0);
  }
  const before = commit("charge");
  const after = commit("collect");
  assert.notEqual(before.commitSha, after.commitSha);
  assert.equal(before.symbolEdges.length, 1);
  assert.equal(after.symbolEdges.length, 1);
  const edge = after.symbolEdges[0];
  assert.equal(after.symbols.find(s => s.id === edge.fromSymbol).name, "work");
  assert.equal(after.symbols.find(s => s.id === edge.toSymbol).name, "collect");
  assert.equal(after.symbols.some(s => s.name === "charge"), false);
  writeFileSync(join(cwd, "worker.ts"), 'throw new Error("uncommitted")');
  assert.deepEqual(graphSnapshot(cwd, "org/project", before.commitSha, 0), before);
  assert.throws(() => graphSnapshot(cwd, "org/project", "--help", 0));
});
