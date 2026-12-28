import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collect, enforce } from "./r11-quality.mjs";

test("checks revisions, validates counts and strips source paths from Vitest results", t => {
  const dir = mkdtempSync(join(tmpdir(), "quality-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const save = (name, x) => writeFileSync(join(dir, name + ".json"), JSON.stringify(x));
  const revision = "a".repeat(40);
  const bind = data => save("run", { revision, suiteName: "repo", vitestSha256: createHash("sha256").update(JSON.stringify(data)).digest("hex") });
  save("load", { revision, samples: [] });
  const input = { numTotalTests: 1, numPassedTests: 1, success: true,
    testResults: [{ status: "passed", name: "/private", assertionResults: [{ status: "passed" }] }] };
  bind(input);
  save("vitest", input);
  const report = collect(revision, dir);
  assert.deepEqual(report.ci.tests, ["passed"]);
  assert.ok(!JSON.stringify(report).includes("private"));
  assert.throws(() => collect("b".repeat(40), dir), /Stale/);
  save("vitest", { ...input, numTotalTests: 2 });
  assert.throws(() => collect(revision, dir), /Unbound/);
  bind({ ...input, numTotalTests: 2 });
  assert.throws(() => collect(revision, dir), /Incomplete/);
});

test("fails the job on stale, inconclusive, unsuccessful and unavailable receipts", async () => {
  const env = { R11_ORIGIN: "https://example.org", R11_WORKSPACE: "w", R11_ADMIN_KEY: "test" };
  const report = { revision: "a".repeat(40) };
  const good = { tenantId: "w", status: "passed", payload: { ...report, gatePassed: true }, auditChecksum: "abc" };
  const send = record => async (_, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["idempotency-key"].length, 64);
    return Response.json({ record });
  };
  assert.equal(await enforce(report, env, send(good)), "abc");
  for (const update of [{ tenantId: "other" }, { status: "timeout" }, { payload: {} }, { status: "failed" }]) {
    await assert.rejects(enforce(report, env, send({ ...good, ...update })));
  }
  await assert.rejects(enforce(report, env, async () => new Response(null, { status: 503 })));
});
