import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

// Read only the explicit files emitted by the trusted CI job. Never run package code here.
export function collect(revision, directory) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) throw Error("Full commit required");
  const read = (name) => {
    const file = join(directory, name + ".json");
    if (statSync(file).size > 16777216) throw Error("Input too large");
    const data = readFileSync(file);
    if (name === "vitest" && createHash("sha256").update(data).digest("hex") !== run.vitestSha256) {
      throw Error("Unbound test report");
    }
    return JSON.parse(data.toString("utf8"));
  };
  const run = read("run");
  const tests = read("vitest");
  const load = read("load");
  if (run.revision !== revision || load.revision !== revision) throw Error("Stale artifacts");
  const assertions = tests.testResults.flatMap(t => t.assertionResults.map(a => a.status));
  if (!assertions.length || assertions.length !== tests.numTotalTests ||
      assertions.filter(x => x === "passed").length !== tests.numPassedTests) {
    throw Error("Incomplete Vitest report");
  }
  if (tests.success !== true || tests.numFailedTests || tests.numFailedTestSuites ||
      tests.testResults.some(t => t.status !== "passed")) assertions.push("failed");
  const { suiteName, baselineSchema, candidateSchema, durationMs, timedOut, foreignReads } = run;
  const report = { schemaVersion: 1, revision, suiteName, baselineSchema, candidateSchema,
    ci: { revision, durationMs, timedOut, tests: assertions, foreignReads }, load };
  if (Buffer.byteLength(JSON.stringify(report)) > 2097152) throw Error("Output too large");
  return report;
}

export async function enforce(report, env, send = fetch) {
  const url = new URL("/api/v2/r11/ci-quality", env.R11_ORIGIN);
  if (url.protocol !== "https:" || !env.R11_ADMIN_KEY || !env.R11_WORKSPACE) throw Error("Trusted HTTPS origin and workspace credentials required");
  const body = JSON.stringify(report);
  const response = await send(url, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "x-api-key": env.R11_ADMIN_KEY, "x-workspace-id": env.R11_WORKSPACE,
      "content-type": "application/json", "idempotency-key": createHash("sha256").update(body).digest("hex") } });
  if (!response.ok) throw Error("Gate unavailable or rejected input (" + response.status + ")");
  const { record } = await response.json();
  if (record?.tenantId !== env.R11_WORKSPACE || record?.payload?.revision !== report.revision ||
      record.status !== "passed" || record.payload.gatePassed !== true) throw Error("Release gate failed");
  return record.auditChecksum;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [revision, directory, mode] = process.argv.slice(2);
  if (mode && mode !== "--enforce") throw Error("Expected --enforce");
  const report = collect(revision, directory);
  console.log(mode ? await enforce(report, process.env) : JSON.stringify(report));
}
