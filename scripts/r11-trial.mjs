import { createHash } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
export const hash = value => createHash("sha256").update(value).digest("hex");
export const pin = value => {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) throw Error("Expected a pinned commit");
  return value;
};
export function git(repo, ...args) {
  return execFileSync("git", ["--no-replace-objects", "-C", repo, ...args], {
    encoding: "utf8", maxBuffer: 2097152, timeout: 7000, stdio: ["ignore", "pipe", "pipe"],
  });
}
export function filePath(value) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]{0,180}\.mjs$/.test(value) ||
      posix.normalize(value) !== value || value.includes("/.")) throw Error("Expected a tracked mjs file");
  return value;
}
export function blob(repo, revision, path) {
  const entry = git(repo, "ls-tree", pin(revision), "--", filePath(path)).trim();
  if (!/^100(?:644|755) blob /.test(entry) || !entry.endsWith("\t" + path)) throw Error("Expected a regular Git blob");
  const source = git(repo, "cat-file", "blob", revision + ":" + path);
  if (!source.trim() || source.includes("\uFFFD") || Buffer.byteLength(source) > 131072) throw Error("Unsupported source");
  return source;
}
export function suite(repo, revision, path, tests) {
  if (path === tests || posix.dirname(path) !== posix.dirname(tests) || !tests.endsWith(".test.mjs")) throw Error("Expected a colocated test");
  const source = blob(repo, revision, path);
  const checks = blob(repo, revision, tests);
  if (!checks.includes("./" + posix.basename(path)) || !checks.includes("node:test")) throw Error("Tests must import this module");
  return { revision, path, tests, source, checks, testDigest: hash(checks) };
}

// For trusted offline CI workers only. Node permissions and a fresh directory
// reduce accidental cross-test access. The outer disposable worker provides isolation.
export async function trial(spec, source, timeout = 5000) {
  const dir = mkdtempSync(join(tmpdir(), "r11-test-"));
  try {
    const test = posix.basename(spec.tests);
    writeFileSync(join(dir, posix.basename(spec.path)), source);
    writeFileSync(join(dir, test), spec.checks);
    return await new Promise(resolve => {
      execFile(process.execPath, ["--permission", "--allow-fs-read=" + dir, "--max-old-space-size=96",
        "--test-reporter=tap", test], {
        cwd: dir, env: { TZ: "UTC", LANG: "C" }, timeout, maxBuffer: 262144, killSignal: "SIGKILL",
      }, (err, output) => {
        const count = Number(output.match(/^# tests (\d+)$/m)?.[1] ?? 0);
        const passed = Number(output.match(/^# pass (\d+)$/m)?.[1] ?? 0);
        const failed = Number(output.match(/^# fail (\d+)$/m)?.[1] ?? 0);
        const complete = count > 0 && passed + failed === count && /^# skipped 0$/m.test(output) &&
          /^# todo 0$/m.test(output) && /^# cancelled 0$/m.test(output);
        const outcome = err?.killed ? "timeout" : !complete ? "invalid" :
          !err && passed === count ? "pass" : err && failed > 0 ? "fail" : "invalid";
        resolve({ outcome, tests: count, passed, sourceDigest: hash(source), testDigest: spec.testDigest });
      });
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
