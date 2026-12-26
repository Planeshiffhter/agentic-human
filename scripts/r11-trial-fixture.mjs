import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function fixture(t, source, checks) {
  const repo = mkdtempSync(join(tmpdir(), "r11-git-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  function git(...args) {
    return execFileSync("git", ["-C", repo, "-c", "user.name=CI", "-c", "user.email=test@example.test",
      "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  }
  git("init", "-q");
  const path = "math.mjs", tests = "math.test.mjs";
  const write = (name, s) => writeFileSync(join(repo, name), s + "\n");
  const commit = (s, base) => {
    if (base) git("switch", "--detach", "-q", base);
    write(path, s);
    git("add", ".");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  write(tests, checks);
  return { repo, path, tests, git, write, commit, revision: commit(source) };
}

export const checks = `import test from "node:test";
import assert from "node:assert/strict";
import { add } from "./math.mjs";
test("add", () => { assert.equal(add(5, 2), 7); });`;
