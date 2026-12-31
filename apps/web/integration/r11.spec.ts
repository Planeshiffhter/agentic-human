import * as rebac from "../app/api/v2/r11/rebac-isolation/route";
import * as rebacAlias from "../app/api/v2/agentic_human/r22-authzed-rebac-tenant-isolation/route";
import * as replay from "../app/api/v2/r11/execution-replay/route";
import * as replayAlias from "../app/api/v2/agentic_human/agent-execution-replay-audit-trail/route";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { PairDelivery } from "../lib/r11/batch2/pair-delivery";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as archive from "../app/api/v2/r11/storage-partitions/route";
import * as archiveAlias from "../app/api/v2/agentic_human/postgres-object-store-partitioning-backup/route";
import {randomBytes} from "node:crypto";
import {readdirSync,statSync,writeFileSync} from "node:fs";
import {Client} from "pg";
import {maintain,restore} from "../scripts/storage/backup";
import {privateObjects} from "../scripts/storage/objects";
import * as cache from "../app/api/v2/r11/build-cache/route";
import * as cacheAlias from "../app/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm/route";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createBatch1RouteHandlers } from "../lib/r11/batch1/route-factory";
import { createBatch2RouteHandlers } from "../lib/r11/batch2/route-factory";
import { createBatch3RouteHandlers } from "../lib/r11/batch3/route-factory";
import { createBatch4RouteHandlers } from "../lib/r11/batch4/route-factory";
import * as edge from "../app/api/v2/r11/edge-perf/route";
import * as edgeAlias from "../app/api/v2/agentic_human/edge-caching-streaming-latency-optimization/route";
import { createBatch5RouteHandlers } from "../lib/r11/batch5/route-factory";
import { createBatch6RouteHandlers } from "../lib/r11/batch6/route-factory";
import { createBatch7RouteHandlers } from "../lib/r11/batch7/route-factory";
import { createBatch8RouteHandlers } from "../lib/r11/batch8/route-factory";
import { createBatch9RouteHandlers } from "../lib/r11/batch9/route-factory";
import { createBatch10RouteHandlers } from "../lib/r11/batch10/route-factory";
import { createBatch11RouteHandlers } from "../lib/r11/batch11/route-factory";
import { createBatch12RouteHandlers } from "../lib/r11/batch12/route-factory";
import * as onboard from "../app/api/v2/r11/onboarding-importer/route";
import * as onboardAlias from "../app/api/v2/agentic_human/zero-friction-importer-interactive-templates/route";
import * as graph from "../app/api/v2/r11/codebase-map/route";
import * as graphAlias from "../app/api/v2/agentic_human/legacy-codebase-archaeological-map-r42-graph-sync/route";
import { createBatch13RouteHandlers } from "../lib/r11/batch13/route-factory";
import * as formal from "../app/api/v2/r11/formal-verification/route";
import * as formalAlias from "../app/api/v2/agentic_human/formal-contract-property-based-verification-node/route";
import { createBatch14RouteHandlers } from "../lib/r11/batch14/route-factory";
import { createBatch15Handlers } from "../lib/r11/batch15/route-factory";
import { createBatch16Handlers } from "../lib/r11/batch16/route-factory";
import { sha256Hex } from "../lib/r11/crypto";
import { admitRequest, recordFailure } from "../lib/r11/admission";
import { GET as health } from "../app/api/v2/r11/health/route";

const url = process.env.R11_INTEGRATION_DATABASE_URL;
if (!url || !process.env.R11_REDIS_URL) throw new Error("Supply disposable PostgreSQL and Redis test services");

const owner = new Pool({ connectionString: url });
const role = "r11_" + randomUUID().replaceAll("-", "");
const password = randomUUID();
const a = randomUUID();
const b = randomUUID();
const user = randomUUID();
const token = randomUUID();
const api = createBatch1RouteHandlers("f02");
const task = { taskTitle: "Build", agentPool: "tests", estimatedUnits: 7 };
const feature = "agentic_human_core_f02_state_f02";
const ledger = "agentic_human_core_f02_usage_ledger";

function request(method: string, body?: unknown, workspace = a, key = "run-1") {
  return new Request("https://app.example.test/api/v2/r11/task-board", {
    method, headers: { "x-api-key": token, "x-workspace-id": workspace, "idempotency-key": key },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  await owner.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
  await owner.query(`GRANT SELECT, UPDATE ON workspace, member TO ${role}`);
  await owner.query(`GRANT SELECT ON personal_access_token TO ${role}`);
  const tables = await owner.query<{ relname: string }>(`
    SELECT c.relname FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND p.polname = 'r11_workspace'`);
  for (const { relname } of tables.rows) {
    if (!/^agentic_human_[a-z0-9_]+$/.test(relname)) throw new Error("Unexpected R11 table");
    const grants = relname.endsWith("_usage_ledger") ? "SELECT, INSERT" : "SELECT, INSERT, UPDATE, DELETE";
    await owner.query(`GRANT ${grants} ON ${relname} TO ${role}`);
  }
  await owner.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)', [user, "R11", user + "@example.test"]);
  for (const id of [a, b]) {
    await owner.query("INSERT INTO workspace (id, name, slug) VALUES ($1, 'Integration', $2)", [id, id]);
    await owner.query("INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [id, user]);
  }
  await owner.query("INSERT INTO personal_access_token (user_id, name, token_hash, token_prefix) VALUES ($1, 'R11', $2, 'test')", [user, sha256Hex(token)]);
  const app = new URL(url);
  app.username = role;
  app.password = password;
  vi.stubEnv("DATABASE_URL", app.toString());
  vi.stubEnv("R11_SIGNING_SECRET", randomUUID());
});

afterAll(async () => {
  vi.unstubAllEnvs();
  try {
    for (const tenant of [a, b]) {
      const cleanup = await owner.connect();
      try {
        await cleanup.query("BEGIN");
        await cleanup.query("SELECT set_config('r11.teardown', $1, true)", [tenant]);
        await cleanup.query("DELETE FROM agentic_human_core_f04_state_f04 WHERE tenant_id=$1", [tenant]);
        await cleanup.query("COMMIT");
      } finally {
        cleanup.release(true);
      }
    }
    const remaining = await owner.query<{ relname: string }>(`
      SELECT c.relname FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
      WHERE c.relnamespace = 'public'::regnamespace AND p.polname = 'r11_workspace'`);
    for (const { relname: table } of remaining.rows) {
      if (!/^agentic_human_[a-z0-9_]+$/.test(table)) throw new Error("Unexpected R11 table");
      await owner.query(`DELETE FROM ${table} WHERE tenant_id IN ($1, $2)`, [a, b]);
    }
    await owner.query("DELETE FROM personal_access_token WHERE user_id=$1", [user]);
    await owner.query("DELETE FROM member WHERE user_id=$1", [user]);
    await owner.query("DELETE FROM workspace WHERE id IN ($1,$2)", [a, b]);
    await owner.query('DELETE FROM "user" WHERE id=$1', [user]);
    await owner.query(`DROP OWNED BY ${role}`);
    await owner.query(`DROP ROLE ${role}`);
  } finally {
    await owner.end();
  }
});

it("forces all workspace policies, filters unscoped reads and refuses foreign writes", async () => {
  const { rows } = await owner.query(`SELECT c.relname FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relrowsecurity AND c.relforcerowsecurity
    AND p.polname = 'r11_workspace' AND p.polqual IS NOT NULL AND p.polwithcheck IS NOT NULL`);
  expect(rows).toHaveLength(96);
  const client = await owner.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO ${ledger} (id, tenant_id, resource_id, units_consumed) VALUES ($1,$2,'test',1)`, [randomUUID(), b]);
    await client.query(`SET LOCAL ROLE ${role}`);
    expect((await client.query(`SELECT * FROM ${ledger}`)).rows).toHaveLength(0);
    await client.query("SELECT set_config('r11.workspace_id',$1,true)", [a]);
    expect((await client.query(`SELECT * FROM ${ledger}`)).rows).toHaveLength(0);
    await expect(client.query(`INSERT INTO ${ledger} (id, tenant_id, resource_id, units_consumed) VALUES ($1,$2,'test',1)`, [randomUUID(), b])).rejects.toMatchObject({ code: "42501" });
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

it("uses real credentials, serializes concurrent retries and isolates pooled reads", async () => {
  expect((await health()).status).toBe(200);
  expect((await api.GET(request("GET", undefined, randomUUID()))).status).toBe(401);
  expect((await api.GET(new Request("https://app.example.test/", { headers: { "x-api-key": token } }))).status).toBe(401);
  expect((await api.POST(request("POST", {}))).status).toBe(400);
  const results = await Promise.all([api.POST(request("POST", task)), api.POST(request("POST", task))]);
  expect(results.map(r => r.status).sort()).toEqual([200, 201]);
  const { item } = await results[0]!.json();
  expect((await results[1]!.json()).item.id).toBe(item.id);
  expect((await owner.query(`SELECT units_consumed FROM ${ledger} WHERE tenant_id=$1`, [a])).rows).toEqual([{ units_consumed: 7 }]);
  expect((await (await api.GET(request("GET", undefined, b))).json()).items).toEqual([]);
  const patch = { id: item.id, expectedVersion: 1, status: "completed" };
  expect((await api.PATCH(request("PATCH", patch))).status).toBe(200);
  expect((await api.PATCH(request("PATCH", patch))).status).toBe(409);
  expect((await api.DELETE(request("DELETE", { id: item.id }))).status).toBe(200);
  expect((await (await api.GET(request("GET"))).json()).items).toEqual([]);
});

it("checks Structural merge on both routes and rolls back disputed receipts", async () => {
  const primary = await import("../app/api/v2/r11/ast-merge/route");
  const alias = await import("../app/api/v2/agentic_human/ast-aware-semantic-conflict-resolver/route");
  const ledger = "agentic_human_batch12_usage_ledger";
  const table = "agentic_human_ast_conflict_resolvers_f58";

  const report = {
    schemaVersion: 1, revision: "a".repeat(40), base: "b".repeat(40), left: "a".repeat(40), right: "c".repeat(40),
    path: "math.mjs", testDigest: "d".repeat(64), inputs: ["a","b","c"].map(x => x.repeat(64)),
    conflicts: [] as string[], run: { outcome: "pass", passed: 1, tests: 1, sourceDigest: "e".repeat(64),
      testDigest: "d".repeat(64) },
  };
  const send = (value: unknown = report, key = "release-58", workspace = a) => request("POST", value, workspace, key);
  expect((await primary.POST(send({ ...report, invalid:true }))).status).toBe(400);
  expect((await alias.POST(send({ ...report, revision: "d".repeat(40) }))).status).toBe(409);
  const replies = await Promise.all([primary.POST(send()), alias.POST(send())]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 201]);
  const result = await replies[0]!.json();
  expect(result.record.payload.revision).toEqual(report.revision);
  expect((await replies[1]!.json()).record.id).toBe(result.record.id);
  expect((await owner.query("SELECT count(*)::int AS n FROM " + ledger + " WHERE tenant_id=$1 AND feature_id=$2 AND operation='POST'", [a, "R11-F58"])).rows[0].n).toBe(1);
  expect((await (await alias.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await primary.GET(stream)).text()).toContain(result.record.id);
  expect((await primary.PATCH(request("PATCH", { id: result.record.id, expectedVersion: 1, status: "passed" }))).status).toBe(409);
  expect((await alias.DELETE(request("DELETE", { id: result.record.id }))).status).toBe(409);
  expect(result.record.status).toBe("tested");
  const disputed = { ...report, run: null, conflicts: ["add"] };
  expect((await alias.POST(send(disputed))).status).toBe(409);
  expect((await (await primary.POST(send(disputed, "disputed"))).json()).record.status).toBe("review");
  await owner.query("REVOKE INSERT ON " + ledger + " FROM " + role);
  try {
    expect((await alias.POST(send(report, "reverted-58"))).status).toBe(503);
    expect((await owner.query("SELECT id FROM " + table + " WHERE tenant_id=$1 AND idempotency_key=$2", [a, "reverted-58"])).rows).toEqual([]);
  } finally { await owner.query("GRANT INSERT ON " + ledger + " TO " + role); }
  await owner.query("UPDATE member SET role='member' WHERE workspace_id=$1", [a]);
  try { expect((await primary.POST(send())).status).toBe(403); }
  finally { await owner.query("UPDATE member SET role='owner' WHERE workspace_id=$1", [a]); }
});

it("checks Patch race on both routes and rolls back disputed receipts", async () => {
  const primary = await import("../app/api/v2/r11/patch-racing/route");
  const alias = await import("../app/api/v2/agentic_human/speculative-parallel-patch-racing/route");
  const ledger = "agentic_human_batch9_usage_ledger";
  const table = "agentic_human_speculative_patch_races_f42";

  const report = {
    schemaVersion: 1, priority: "P0", revision: "a".repeat(40), base: "a".repeat(40), path: "math.mjs",
    baseline: { outcome: "fail", passed: 0, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
    candidates: ["c","b","f"].map(c => ({ commit: c.repeat(40), diffLines: 2, outcome: "pass", passed: 1,
      tests: 1, testDigest: "e".repeat(64), sourceDigest: c.repeat(64) })),
  };
  const send = (value: unknown = report, key = "release-42", workspace = a) => request("POST", value, workspace, key);
  expect((await primary.POST(send({ ...report, invalid:true }))).status).toBe(400);
  expect((await alias.POST(send({ ...report, revision: "d".repeat(40) }))).status).toBe(409);
  const replies = await Promise.all([primary.POST(send()), alias.POST(send())]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 201]);
  const result = await replies[0]!.json();
  expect(result.record.payload.revision).toEqual(report.revision);
  expect((await replies[1]!.json()).record.id).toBe(result.record.id);
  expect((await owner.query("SELECT count(*)::int AS n FROM " + ledger + " WHERE tenant_id=$1 AND feature_id=$2 AND operation='POST'", [a, "R11-F42"])).rows[0].n).toBe(1);
  expect((await (await alias.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await primary.GET(stream)).text()).toContain(result.record.id);
  expect((await primary.PATCH(request("PATCH", { id: result.record.id, expectedVersion: 1, status: "passed" }))).status).toBe(409);
  expect((await alias.DELETE(request("DELETE", { id: result.record.id }))).status).toBe(409);
  expect(result.record.payload.winner).toBe("b".repeat(40));
  const slower = { ...report, candidates: report.candidates.map(c => ({ ...c, diffLines: 4 })) };
  expect((await alias.POST(send(slower))).status).toBe(409);
  await owner.query("REVOKE INSERT ON " + ledger + " FROM " + role);
  try {
    expect((await alias.POST(send(report, "reverted-42"))).status).toBe(503);
    expect((await owner.query("SELECT id FROM " + table + " WHERE tenant_id=$1 AND idempotency_key=$2", [a, "reverted-42"])).rows).toEqual([]);
  } finally { await owner.query("GRANT INSERT ON " + ledger + " TO " + role); }
  await owner.query("UPDATE member SET role='member' WHERE workspace_id=$1", [a]);
  try { expect((await primary.POST(send())).status).toBe(403); }
  finally { await owner.query("UPDATE member SET role='owner' WHERE workspace_id=$1", [a]); }
});

it("checks CI quality on both routes and rolls back disputed receipts", async () => {
  const primary = await import("../app/api/v2/r11/ci-quality/route");
  const alias = await import("../app/api/v2/agentic_human/automated-contract-load-regression-ci-suite/route");
  const ledger = "agentic_human_batch3_usage_ledger";
  const table = "agentic_human_ci_quality_snapshots_f15";

  const report = {
  schemaVersion: 1, revision: "a".repeat(40), suiteName: "ci",
  baselineSchema: { id: "string" }, candidateSchema: { id: "string" },
  ci: { revision: "a".repeat(40), durationMs: 500, timedOut: false, tests: ["passed"], foreignReads: Array(10).fill(403) },
  load: { revision: "a".repeat(40), samples: Array.from({length: 20}, () => ({ ms: 250, status: 200 })) }
};
  const send = (value: unknown = report, key = "release-15", workspace = a) => request("POST", value, workspace, key);
  expect((await primary.POST(send({ ...report, invalid:true }))).status).toBe(400);
  expect((await alias.POST(send({ ...report, revision: "d".repeat(40) }))).status).toBe(409);
  const replies = await Promise.all([primary.POST(send()), alias.POST(send())]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 201]);
  const result = await replies[0]!.json();
  expect(result.record.payload.revision).toEqual(report.revision);
  expect((await replies[1]!.json()).record.id).toBe(result.record.id);
  expect((await owner.query("SELECT count(*)::int AS n FROM " + ledger + " WHERE tenant_id=$1 AND feature_id=$2 AND operation='POST'", [a, "R11-F15"])).rows[0].n).toBe(1);
  expect((await (await alias.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await primary.GET(stream)).text()).toContain(result.record.id);
  expect((await primary.PATCH(request("PATCH", { id: result.record.id, expectedVersion: 1, status: "passed" }))).status).toBe(409);
  expect((await alias.DELETE(request("DELETE", { id: result.record.id }))).status).toBe(409);
  expect(result.record.status).toBe("passed");
  const foreignReads = [];
  for (let i = 0; i < 10; i++) {
    foreignReads.push((await primary.GET(request("GET", undefined, randomUUID()))).status);
  }
  expect(new Set(foreignReads)).toEqual(new Set([401]));
  const samples = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    const response = await alias.GET(request("GET"));
    expect(response.status).toBe(200);
    samples.push({ ms: performance.now() - start, status: response.status });
  }
  const measured = await primary.POST(send({ ...report, load: { ...report.load, samples },
    ci: { ...report.ci, foreignReads } }, "measured"));
  const measuredGate = (await measured.json()).record.payload;
  expect(measuredGate.p95Ms).toBe(samples.map(s => s.ms).sort((a,b) => a-b)[18]);
  expect(measuredGate.gatePassed).toBe(measuredGate.p95Ms <= 250);
  console.info("Quality gate measured p95 in ms", measuredGate.p95Ms);
  const late = { ...report, ci: { ...report.ci, timedOut: true } };
  expect((await alias.POST(send(late))).status).toBe(409);
  expect((await (await primary.POST(send(late, "timeout"))).json()).record.status).toBe("timeout");
  await owner.query("REVOKE INSERT ON " + ledger + " FROM " + role);
  try {
    expect((await alias.POST(send(report, "reverted-15"))).status).toBe(503);
    expect((await owner.query("SELECT id FROM " + table + " WHERE tenant_id=$1 AND idempotency_key=$2", [a, "reverted-15"])).rows).toEqual([]);
  } finally { await owner.query("GRANT INSERT ON " + ledger + " TO " + role); }
  await owner.query("UPDATE member SET role='member' WHERE workspace_id=$1", [a]);
  try { expect((await primary.POST(send())).status).toBe(403); }
  finally { await owner.query("UPDATE member SET role='owner' WHERE workspace_id=$1", [a]); }
});

it("checks Repository evaluation on both routes and rolls back disputed receipts", async () => {
  const primary = await import("../app/api/v2/r11/swebench-eval/route");
  const alias = await import("../app/api/v2/agentic_human/continuous-repo-specific-swe-bench-eval-harness/route");
  const ledger = "agentic_human_batch14_usage_ledger";
  const table = "agentic_human_swebench_evals_f67";

  const report = {
    schemaVersion: 1, revision: "a".repeat(40), snapshot: "a".repeat(40), manifestDigest: "f".repeat(64),
    corpus: "math", version: 1, cutoff: 1640000000, models: ["model1","model2"],
    examples: [{ id: "add", path: "math.mjs", base: "b".repeat(40), solution: "c".repeat(40), timestamp: 1690000000,
      before: { outcome: "fail", passed: 0, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
      reference: { outcome: "pass", passed: 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: "b".repeat(64) },
      runs: ["d","e"].map((c,i) => ({ commit: c.repeat(40), model: "model"+(i+1), outcome: i ? "fail" : "pass",
        passed: i ? 0 : 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: c.repeat(64) })) }],
  };
  const send = (value: unknown = report, key = "release-67", workspace = a) => request("POST", value, workspace, key);
  expect((await primary.POST(send({ ...report, invalid:true }))).status).toBe(400);
  expect((await alias.POST(send({ ...report, revision: "d".repeat(40) }))).status).toBe(409);
  const replies = await Promise.all([primary.POST(send()), alias.POST(send())]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 201]);
  const result = await replies[0]!.json();
  expect(result.record.payload.revision).toEqual(report.revision);
  expect((await replies[1]!.json()).record.id).toBe(result.record.id);
  expect((await owner.query("SELECT count(*)::int AS n FROM " + ledger + " WHERE tenant_id=$1 AND feature_id=$2 AND operation='POST'", [a, "R11-F67"])).rows[0].n).toBe(1);
  expect((await (await alias.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await primary.GET(stream)).text()).toContain(result.record.id);
  expect((await primary.PATCH(request("PATCH", { id: result.record.id, expectedVersion: 1, status: "passed" }))).status).toBe(409);
  expect((await alias.DELETE(request("DELETE", { id: result.record.id }))).status).toBe(409);
  expect(result.record.payload.scores[0].score).toBe(1);
  expect((await alias.POST(send({ ...report, version: 2 }))).status).toBe(409);
  expect((await alias.POST(send({ ...report, cutoff: 1690000000 }, "contaminated"))).status).toBe(400);
  await owner.query("REVOKE INSERT ON " + ledger + " FROM " + role);
  try {
    expect((await alias.POST(send(report, "reverted-67"))).status).toBe(503);
    expect((await owner.query("SELECT id FROM " + table + " WHERE tenant_id=$1 AND idempotency_key=$2", [a, "reverted-67"])).rows).toEqual([]);
  } finally { await owner.query("GRANT INSERT ON " + ledger + " TO " + role); }
  await owner.query("UPDATE member SET role='member' WHERE workspace_id=$1", [a]);
  try { expect((await primary.POST(send())).status).toBe(403); }
  finally { await owner.query("UPDATE member SET role='owner' WHERE workspace_id=$1", [a]); }
});

it("binds finite proofs to workspaces, rolls back failed accounting and protects the persisted verdict", async () => {
  const contract = {
    schemaVersion: 1, repoSlug: "acme/ledger", prNumber: 5, revision: "d".repeat(40),
    variables: [{ name: "x", min: -10, max: 10 }],
    invariants: [{ name: "square", left: ["x", "x", "*"], relation: ">=", right: [0] }],
  };
  const submit = (key: string, change = {}) => request("POST", { ...contract, ...change }, a, key);
  expect((await formal.POST(submit("fake", { invariantViolations: 0 }))).status).toBe(400);
  expect((await formal.POST(submit("large", { more: "x".repeat(33000) }))).status).toBe(413);
  const responses = await Promise.all([formal.POST(submit("proof")), formalAlias.POST(submit("proof"))]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 201]);
  const { record } = await responses[0]!.json();
  expect((await responses[1]!.json()).record).toEqual(record);
  expect(record.payloadJson.proofArtifactSha256).toMatch(/^[a-f0-9]{64}$/);
  expect((await formal.POST(submit("proof", { prNumber: 7 }))).status).toBe(409);
  expect((await owner.query("SELECT sum(units)::int AS n FROM agentic_human_batch14_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F66'", [a])).rows[0].n).toBe(1);
  expect((await (await formalAlias.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  expect((await formal.PATCH(request("PATCH", { id: record.id, expectedVersion: 1, status: "completed" }))).status).toBe(405);
  expect((await formalAlias.DELETE(request("DELETE", { id: record.id }))).status).toBe(405);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await formalAlias.GET(stream)).text()).toContain(record.id);
  const limited = await (await formal.POST(submit("limited", { maxCases: 1 }))).json();
  expect(limited.record.payloadJson).toMatchObject({ verdict: "case_limit", proofArtifactSha256: null });
  const failure = await (await formalAlias.POST(submit("failure", {
    invariants: [{ name: "sign", left: ["x"], relation: ">=", right: [0] }],
  }))).json();
  expect(failure.record.payloadJson.counterexample.input).toEqual({ x: -10 });
  const table = "agentic_human_formal_verifications_f66";
  await owner.query(`REVOKE INSERT ON agentic_human_batch14_usage_ledger FROM ${role}`);
  try {
    expect((await formal.POST(submit("rollback"))).status).toBe(503);
    expect((await owner.query(`SELECT 1 FROM ${table} WHERE tenant_id=$1 AND idempotency_key='rollback'`, [a])).rowCount).toBe(0);
  } finally {
    await owner.query(`GRANT INSERT ON agentic_human_batch14_usage_ledger TO ${role}`);
  }
  await owner.query(`UPDATE ${table} SET status='proved' WHERE id=$1`, [failure.record.id]);
  expect((await formal.GET(request("GET"))).status).toBe(409);
  await owner.query(`UPDATE ${table} SET status='counterexample' WHERE id=$1`, [failure.record.id]);
});

it("checks Mutation gate on both routes and rolls back disputed receipts", async () => {
  const primary = await import("../app/api/v2/r11/mutation-gate/route");
  const alias = await import("../app/api/v2/agentic_human/mutation-testing-edge-case-synthesis-gate/route");
  const ledger = "agentic_human_batch13_usage_ledger";
  const table = "agentic_human_mutation_gates_f64";

  const report = {
    schemaVersion: 1, revision: "a".repeat(40), head: "a".repeat(40), base: "b".repeat(40), path: "math.mjs",
    baseline: { outcome: "pass", passed: 1, tests: 1, testDigest: "e".repeat(64), sourceDigest: "a".repeat(64) },
    mutants: [{ line: 2, column: 9, from: "+", to: "-", outcome: "fail", tests: 1, passed: 0,
      testDigest: "e".repeat(64), sourceDigest: "b".repeat(64) }],
  };
  const send = (value: unknown = report, key = "release-64", workspace = a) => request("POST", value, workspace, key);
  expect((await primary.POST(send({ ...report, invalid:true }))).status).toBe(400);
  expect((await alias.POST(send({ ...report, revision: "d".repeat(40) }))).status).toBe(409);
  const replies = await Promise.all([primary.POST(send()), alias.POST(send())]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 201]);
  const result = await replies[0]!.json();
  expect(result.record.payload.revision).toEqual(report.revision);
  expect((await replies[1]!.json()).record.id).toBe(result.record.id);
  expect((await owner.query("SELECT count(*)::int AS n FROM " + ledger + " WHERE tenant_id=$1 AND feature_id=$2 AND operation='POST'", [a, "R11-F64"])).rows[0].n).toBe(1);
  expect((await (await alias.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await primary.GET(stream)).text()).toContain(result.record.id);
  expect((await primary.PATCH(request("PATCH", { id: result.record.id, expectedVersion: 1, status: "passed" }))).status).toBe(409);
  expect((await alias.DELETE(request("DELETE", { id: result.record.id }))).status).toBe(409);
  expect(result.record.payload.gatePassed).toBe(true);
  report.mutants[0]!.outcome = "timeout";
  expect((await primary.POST(send())).status).toBe(409);
  expect((await (await alias.POST(send(report, "incomplete"))).json()).record.status).toBe("inconclusive");
  await owner.query("REVOKE INSERT ON " + ledger + " FROM " + role);
  try {
    expect((await alias.POST(send(report, "reverted-64"))).status).toBe(503);
    expect((await owner.query("SELECT id FROM " + table + " WHERE tenant_id=$1 AND idempotency_key=$2", [a, "reverted-64"])).rows).toEqual([]);
  } finally { await owner.query("GRANT INSERT ON " + ledger + " TO " + role); }
  await owner.query("UPDATE member SET role='member' WHERE workspace_id=$1", [a]);
  try { expect((await primary.POST(send())).status).toBe(403); }
  finally { await owner.query("UPDATE member SET role='owner' WHERE workspace_id=$1", [a]); }
});

it("rolls back the task when the ledger fails and conceals driver errors", async () => {
  await owner.query(`REVOKE INSERT ON ${ledger} FROM ${role}`);
  try {
    const result = await api.POST(request("POST", task, b, "atomic"));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: { code: "SERVICE_UNAVAILABLE" } });
    expect((await owner.query(`SELECT * FROM ${feature} WHERE tenant_id=$1`, [b])).rowCount).toBe(0);
  } finally {
    await owner.query(`GRANT INSERT ON ${ledger} TO ${role}`);
  }
});

const cacheTable = "agentic_human_hermetic_build_caches_f48";
const usageTable = "agentic_human_batch10_usage_ledger";
const bytes = Buffer.from([0, 255, 192, 80, 49]);
const address = {
  toolchain: "cargo", toolchainVersion: "1.88", target: "linux-x86_64",
  inputDigest: sha256Hex("Cargo.lock and inputs"), expectedContentHash: sha256Hex(bytes),
};
const upload = { ...address, artifactBase64: bytes.toString("base64") };
function download(workspace = a, changes = {}, route = cacheAlias) {
  return route.GET(new Request("https://app.example.test/api/v2/r11/build-cache?" +
    new URLSearchParams({ ...address, ...changes }), { headers: request("GET", undefined, workspace).headers }));
}

it("isolates F21 rollups across aliases, invalidates changes and denies access after revocation", async () => {
  const body = { benchmarkName: "cold", p95BaselineMs: 110, p95OptimizedMs: 40 };
  const create = () => request("POST", body, a, "edge-1");
  const writes = await Promise.all([edge.POST(create()), edgeAlias.POST(create())]);
  expect(writes.map(r => r.status).sort()).toEqual([200, 201]);
  const { record } = await writes[0]!.json();
  expect((await edge.POST(request("POST", { ...body, p95OptimizedMs: 30 }, a, "edge-1"))).status).toBe(409);
  const get = async (route: typeof edge, tenant = a) => {
    const response = await route.GET(request("GET", undefined, tenant));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return response.json();
  };
  const reads = await Promise.all([get(edge), get(edgeAlias), get(edge)]);
  expect(reads.map(r => r.edge.cache).sort()).toEqual(["hit", "hit", "miss"]);
  expect(reads[0].records[0].id).toBe(record.id);
  expect((await get(edgeAlias, b)).records).toEqual([]);
  const patch = (expectedVersion: number) => request("PATCH", { id: record.id, status: "disabled", expectedVersion });
  expect((await edgeAlias.PATCH(patch(1))).status).toBe(200);
  expect((await edge.PATCH(patch(1))).status).toBe(409);
  expect((await get(edge)).edge.cache).toBe("miss");
  expect((await get(edgeAlias)).records[0].status).toBe("disabled");
  await owner.query("DELETE FROM member WHERE workspace_id=$1 AND user_id=$2", [a, user]);
  try {
    for (const route of [edge, edgeAlias]) {
      const denied = await route.GET(request("GET"));
      expect([401, 403]).toContain(denied.status);
      expect(await denied.text()).not.toContain(record.id);
    }
  } finally {
    await owner.query("INSERT INTO member (workspace_id,user_id,role) VALUES ($1,$2,'owner')", [a,user]);
  }
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await edgeAlias.GET(stream)).text()).toContain(record.id);
  const remove = (expectedVersion: number) => request("DELETE", { id: record.id, expectedVersion });
  expect((await edge.DELETE(remove(1))).status).toBe(409);
  expect((await edgeAlias.DELETE(remove(2))).status).toBe(200);
  expect(await get(edge)).toMatchObject({ records: [], edge: { cache: "miss" } });
  const ledger = "agentic_human_batch5_usage_ledger";
  await owner.query("REVOKE INSERT ON " + ledger + " FROM " + role);
  try {
    expect((await edge.POST(request("POST", body, a, "rollback"))).status).toBe(503);
  } finally {
    await owner.query("GRANT INSERT ON " + ledger + " TO " + role);
  }
  expect((await get(edgeAlias)).records).toEqual([]);
  expect((await owner.query("SELECT count(*)::int AS n FROM " + ledger +
    " WHERE tenant_id=$1 AND feature_id='R11-F21' AND operation='POST'", [a])).rows[0].n).toBe(1);
});

it("verifies actual cache bytes across both routes and rejects foreign, stale or corrupted artifacts", async () => {
  const write = (key: string, changes = {}) => cache.POST(request("POST", { ...upload, ...changes }, a, key));
  expect((await write("wrong", { artifactBase64: "YWJj" })).status).toBe(400);
  expect((await write("junk", { coldBuildMs: 1 })).status).toBe(400);
  expect((await write("")).status).toBe(400);
  expect((await write("huge", { artifactBase64: "A".repeat(5600000) })).status).toBe(413);
  const responses = await Promise.all([
    write("first"), cacheAlias.POST(request("POST", upload, a, "first")), write("second"),
  ]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 200, 201]);
  const results = await Promise.all(responses.map(r => r.json()));
  const id = results[0].record.id;
  for (const result of results) {
    expect(result.record.id).toBe(id);
    expect(JSON.stringify(result)).not.toContain("artifactBase64");
  }
  expect((await write("second", { target: "new" })).status).toBe(409);
  expect((await owner.query(`SELECT count(*)::int AS n, sum(units_consumed)::int AS units FROM ${usageTable}
    WHERE tenant_id=$1 AND feature_id='R11-F48'`, [a])).rows).toEqual([{ n: 3, units: 1 }]);
  // Old metadata-only records must never be offered for download.
  await owner.query(`INSERT INTO ${cacheTable} (tenant_id, idempotency_key, status, audit_checksum)
    VALUES ($1, 'legacy', 'cache_cold', 'legacy')`, [a]);
  const list = await (await cacheAlias.GET(request("GET"))).json();
  await owner.query(`DELETE FROM ${cacheTable} WHERE tenant_id=$1 AND idempotency_key='legacy'`, [a]);
  expect(list.records).toHaveLength(1);
  expect(JSON.stringify(list)).not.toContain("artifactBase64");
  expect((await (await cache.GET(request("GET", undefined, b))).json()).records).toEqual([]);
  const events = request("GET");
  events.headers.set("accept", "text/event-stream");
  const stream = await (await cache.GET(events)).text();
  expect(stream).toContain(id);
  expect(stream).not.toContain("artifactBase64");
  expect((await download(b)).status).toBe(404);
  for (const changes of [{ toolchainVersion: "1.89" }, { toolchain: "bazel" }, { inputDigest: sha256Hex("other") },
    { target: "arm64" }, { expectedContentHash: sha256Hex("wrong") }]) {
    expect((await download(a, changes)).status).toBe(404);
  }
  const hit = await download();
  expect(hit.status).toBe(200);
  expect(hit.headers.get("cache-control")).toBe("no-store");
  expect(Buffer.from(await hit.arrayBuffer())).toEqual(bytes);
  const invalidate = { id, status: "invalidated", expectedVersion: 1 };
  expect((await cache.PATCH(request("PATCH", { ...invalidate, payloadPatch: { size: 42 } }))).status).toBe(400);
  const changed = await cacheAlias.PATCH(request("PATCH", invalidate));
  expect(changed.status).toBe(200);
  expect(await changed.text()).not.toContain("artifactBase64");
  expect((await download()).status).toBe(404);
  expect((await cache.PATCH(request("PATCH", invalidate))).status).toBe(409);
  expect((await cache.DELETE(request("DELETE", { id, expectedVersion: 1 }))).status).toBe(409);
  expect((await cache.PATCH(request("PATCH", { id, status: "verified", expectedVersion: 2 }))).status).toBe(200);
  expect((await download(a, {}, cache)).status).toBe(200);
  await owner.query(`UPDATE ${cacheTable} SET payload_json=jsonb_set(payload_json, '{artifactBase64}', '"YWJj"') WHERE id=$1`, [id]);
  expect((await download()).status).toBe(409);
  expect((await write("another")).status).toBe(409);
  expect((await cacheAlias.DELETE(request("DELETE", { id, expectedVersion: 3 }))).status).toBe(200);
  expect((await download()).status).toBe(404);
  expect((await write("second")).status).toBe(409);
  expect((await owner.query(`SELECT 1 FROM ${cacheTable} WHERE tenant_id=$1`, [a])).rowCount).toBe(0);
});

it("rolls back cache writes and fails closed when accounting or access is unavailable", async () => {
  await owner.query(`REVOKE INSERT ON ${usageTable} FROM ${role}`);
  try {
    expect((await cacheAlias.POST(request("POST", upload, b, "rollback"))).status).toBe(503);
    expect((await owner.query(`SELECT 1 FROM ${cacheTable} WHERE tenant_id=$1`, [b])).rowCount).toBe(0);
  } finally {
    await owner.query(`GRANT INSERT ON ${usageTable} TO ${role}`);
  }
  expect((await cache.POST(request("POST", upload, b, "rollback"))).status).toBe(201);
  try {
    await owner.query("UPDATE member SET role='member' WHERE workspace_id=$1 AND user_id=$2", [b, user]);
    expect((await cache.POST(request("POST", upload, b))).status).toBe(403);
    expect((await download(b)).status).toBe(200);
    await owner.query("DELETE FROM member WHERE workspace_id=$1 AND user_id=$2", [b, user]);
    expect((await download(b)).status).toBe(401);
  } finally {
    await owner.query("DELETE FROM member WHERE workspace_id=$1 AND user_id=$2", [b, user]);
    await owner.query("INSERT INTO member (workspace_id, user_id, role) VALUES ($1,$2,'owner')", [b, user]);
  }
});

it("archives and restores only the selected workspace month, retaining verified encrypted objects",async()=>{
 const month="2024-02";
 const body={periodMonth:month,tableName:"activity_log",retentionDays:7};
 const create=(key:string,tenant=a)=>archive.POST(request("POST",body,tenant,key));
 const responses=await Promise.all([create("archive"),archiveAlias.POST(request("POST",body,a,"archive"))]);
 expect(responses.map(r=>r.status).sort()).toEqual([200,201]);
 const {record}=await responses[0]!.json();
 expect((await archive.POST(request("POST",{...body,retentionDays:21},a,"archive"))).status).toBe(409);
 const cancel={schemaVersion:1,id:record.id,expectedVersion:1,action:"cancel"};
 expect((await archive.PATCH(request("PATCH",cancel,b))).status).toBe(404);
 expect((await archive.DELETE(request("DELETE",{...cancel,expectedVersion:9}))).status).toBe(409);
 await owner.query("REVOKE INSERT ON agentic_human_batch4_usage_ledger FROM "+role);
 try{expect((await create("rollback")).status).toBe(503)}
 finally{await owner.query("GRANT INSERT ON agentic_human_batch4_usage_ledger TO "+role)}
 expect((await owner.query("SELECT count(*)::int n FROM agentic_human_storage_partition_catalog_f17 WHERE tenant_id=$1",[a])).rows[0].n).toBe(1);
 expect((await owner.query("SELECT sum(units_consumed)::int n FROM agentic_human_batch4_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F17'",[a])).rows[0].n).toBe(1);
 const database="r11_recover_"+randomUUID().replaceAll("-","");
 const dir=mkdtempSync(join(tmpdir(),"r11-cold-"));
 const key=randomBytes(32).toString("hex");
 const store=await privateObjects(dir,key);
 const dest=new URL(url!);dest.pathname="/"+database;
 const db=new Client({connectionString:url});
 const clean=new Client({connectionString:dest.toString()});
 await db.connect();
 let created=false;
 try{
  await owner.query("CREATE DATABASE "+database);
  created=true;
  await clean.connect();
  await db.query(`INSERT INTO activity_log(workspace_id,action,created_at,details)
    SELECT $1,'private-event-'||n,'2024-02-29 11:20:10.000001Z'::timestamptz + n*interval '1 microsecond','{"large":9007199254740993}'::jsonb
    FROM generate_series(1,131)n`,[a]);
  await db.query(`INSERT INTO activity_log(workspace_id,action,created_at) VALUES
    ($1,'other-month','2024-03-01 00:00:00Z'),($2,'other-workspace','2024-02-19 00:00:00Z')`,[a,b]);
  await expect(maintain(db,store,b,record.id)).rejects.toThrow("Unknown snapshot");
  await db.query("UPDATE member SET role='member' WHERE workspace_id=$1",[a]);
  try{
   expect((await create("denied")).status).toBe(403);
   await expect(maintain(db,store,a,record.id)).rejects.toThrow("revoked");
  }finally{await db.query("UPDATE member SET role='owner' WHERE workspace_id=$1",[a])}
  const cli=execFileSync(process.execPath,["--import","tsx","scripts/storage/run.ts","maintain",a],{
   env:{...process.env,R11_BACKUP_ROOT:dir,R11_BACKUP_KEY:key,R11_ARCHIVE_DATABASE_URL:url!},encoding:"utf8",timeout:15000,
  });
  expect(cli).toContain(record.id+" backed_up");
  expect(await maintain(db,store,a,record.id)).toBe("backed_up");
  const response=await (await archiveAlias.GET(request("GET"))).json();
  const proof=response.records[0].payload;
  expect(proof.count).toBe(131);expect(proof.checksum).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(response)).not.toContain("generation");
  expect((await archive.DELETE(request("DELETE",cancel))).status).toBe(409);
  const names=readdirSync(dir);expect(names).toHaveLength(4);
  for(const name of names){
   const file=join(dir,name);
   expect(statSync(file).mode&0o077).toBe(0);
   expect(readFileSync(file).includes("private-event")).toBe(false);
  }
  expect((await db.query("SELECT has_schema_privilege($1,'r11_storage','USAGE') AS permitted",[role])).rows[0].permitted).toBe(false);
  await expect(restore(db,clean,await privateObjects(dir,randomBytes(32).toString("hex")),a,record.id)).rejects.toThrow();
  const other=(await (await create("keep-neighbor")).json()).record;
  expect(await maintain(db,store,a,other.id)).toBe("backed_up");
  const file=join(dir,names[0]!);
  const saved=readFileSync(file);
  writeFileSync(file,saved.subarray(0,saved.length-1));
  await expect(restore(db,clean,store,a,record.id)).rejects.toThrow();
  expect((await clean.query("SELECT to_regnamespace('r11_recovery') AS schema")).rows[0].schema).toBeNull();
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.parse(proof.expiresAt)+1);
  try{
   await expect(maintain(db,store,a,record.id)).rejects.toThrow();
   expect((await db.query("SELECT count(*)::int n FROM r11_storage.archive WHERE snapshot=$1",[record.id])).rows[0].n).toBe(131);
   writeFileSync(file,saved);
   expect(await maintain(db,store,a,record.id)).toBe("archived");
   expect((await db.query("SELECT count(*)::int n FROM r11_storage.archive WHERE snapshot=$1",[record.id])).rows[0].n).toBe(0);
  }finally{clock.mockRestore()}
  expect((await db.query("SELECT count(*)::int n FROM r11_storage.archive WHERE snapshot=$1",[other.id])).rows[0].n).toBe(131);
  const verified=await restore(db,clean,store,a,record.id);
  expect(verified).toEqual({version:1,count:131,pages:3,checksum:proof.checksum});
  await owner.query("DELETE FROM r11_storage.archive WHERE snapshot=$1",[other.id]);
  const restored=(await clean.query("SELECT count(*)::int n, bool_and(workspace_id=$1 AND details->>'large'='9007199254740993' AND action LIKE 'private-event-%') AS valid FROM r11_recovery.activity_log",[a])).rows[0];
  expect(restored).toEqual({n:131,valid:true});
  await expect(restore(db,clean,store,a,record.id)).rejects.toThrow("empty");
  console.info("Reconciled activity backup",verified.count,verified.checksum);
 }finally{
  await clean.end();await db.end();
  if(created)await owner.query("DROP DATABASE "+database);
  rmSync(dir,{recursive:true,force:true});
 }
},30000);

it("restores the pnpm workspace catalog build byte for byte and measures its hot path", async () => {
  const directory = mkdtempSync(join(tmpdir(), "r11-cache-"));
  try {
    const source = "lib/r11/catalog.ts";
    const version = execFileSync("tsc6", ["--version"], { encoding: "utf8" }).trim().split(" ").at(-1);
    const args = ["--ignoreConfig", "--target", "es2022", "--skipLibCheck", "--strict", "--outDir", directory, source];
    const start = performance.now();
    execFileSync("tsc6", args, { timeout: 15000 });
    const artifact = readFileSync(join(directory, "catalog.js"));
    const cold = performance.now() - start;
    const locator = {
      toolchain: "pnpm", toolchainVersion: "tsc-" + version, target: "es2022",
      inputDigest: sha256Hex(readFileSync(source)), expectedContentHash: sha256Hex(artifact),
    };
    expect((await cache.POST(request("POST", { ...locator, artifactBase64: artifact.toString("base64") }, a, "catalog"))).status).toBe(201);
    const timings = [];
    for (let sample = 0; sample < 10; sample++) {
      const before = performance.now();
      const response = await download(a, locator);
      const restored = Buffer.from(await response.arrayBuffer());
      const hash = sha256Hex(restored);
      timings.push(performance.now() - before);
      expect(response.status).toBe(200);
      expect(hash).toBe(locator.expectedContentHash);
      expect(restored.equals(artifact)).toBe(true);
    }
    const median = timings.sort((x, y) => x - y)[5]!;
    console.info("R11-F48 local catalog build", { version, bytes: artifact.length, cold, median,
      savingPercent: (1 - median / cold) * 100 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("shares admission and failures across requests without blocking another workspace", async () => {
  const scope = "r11:{" + randomUUID() + ":test}";
  const results = await Promise.all(Array.from({ length: 61 }, () => admitRequest(scope)));
  expect(results.filter(status => status === 200)).toHaveLength(60);
  expect(results).toContain(429);
  await Promise.all(Array.from({ length: 5 }, () => recordFailure(scope)));
  expect(await admitRequest(scope)).toBe(503);
  expect(await admitRequest("r11:{" + randomUUID() + ":test}")).toBe(200);
});

it("atomically replaces a symbol index and rejects stale or foreign graph reads", async () => {
  const repoSlug = "org/repo";
  const make = (commitSha: string, name: string, expectedVersion: number) => ({
    schemaVersion: 1, expectedVersion, repoSlug, commitSha, indexerEngine: "typescript",
    symbols: [
      { id: "a.ts:1:12", name: "charge", path: "a.ts", line: 1 },
      { id: "b.ts:2:7", name, path: "b.ts", line: 2 },
    ],
    symbolEdges: [{ fromSymbol: "a.ts:1:12", toSymbol: "b.ts:2:7", relation: "calls" }],
  });
  const before = make("1".repeat(40), "save", 0);
  const next = make("2".repeat(40), "persist", 1);
  const query = (commitSha: string, symbol: string, tenant = a) => graphAlias.GET(new Request(
    "https://app.example.test/api/v2/r11/codebase-map?" + new URLSearchParams({ repoSlug, commitSha, symbol }),
    { headers: request("GET", undefined, tenant).headers }));
  expect((await graph.POST(request("POST", { ...before, symbols: [] }))).status).toBe(400);
  expect((await graph.POST(request("POST", { ...before, hopLatencyMs: 0 }))).status).toBe(400);
  const concurrent = await Promise.all([graph.POST(request("POST", before)), graphAlias.POST(request("POST", before))]);
  expect(concurrent.map(r => r.status).sort()).toEqual([200, 201]);
  expect((await query(before.commitSha, "save", b)).status).toBe(404);
  expect((await query(before.commitSha, "save")).status).toBe(200);
  expect((await graph.POST(request("POST", next))).status).toBe(409);
  await owner.query(`REVOKE INSERT ON agentic_human_batch13_usage_ledger FROM ${role}`);
  try {
    expect((await graph.POST(request("POST", next, a, "second"))).status).toBe(503);
  } finally {
    await owner.query(`GRANT INSERT ON agentic_human_batch13_usage_ledger TO ${role}`);
  }
  expect((await query(before.commitSha, "save")).status).toBe(200);
  const update = await graphAlias.POST(request("POST", next, a, "second"));
  expect((await update.json()).record.version).toBe(2);
  expect((await graph.POST(request("POST", next, a, "second"))).status).toBe(200);
  expect((await graph.POST(request("POST", before, a, "stale"))).status).toBe(409);
  expect((await query(before.commitSha, "save")).status).toBe(404);
  expect((await query(next.commitSha, "save")).status).toBe(404);
  const samples = [];
  for (let i = 0; i < 20; i++) {
    const data = await (await query(next.commitSha, "charge")).json();
    expect(data.neighbors[0].name).toBe("persist");
    expect(data.edges).toEqual(next.symbolEdges);
    samples.push(data.hopLatencyMs);
  }
  console.info("R11-F62 p95 hop ms", samples.sort((x, y) => x - y)[18]);
  const list = await (await graph.GET(request("GET"))).json();
  expect(list.records).toHaveLength(1);
  expect(list.records[0].payloadJson.symbols).toBeUndefined();
  expect((await graph.DELETE(request("DELETE"))).status).toBe(405);
  const usage = await owner.query("SELECT sum(units)::int AS units FROM agentic_human_batch13_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F62'", [a]);
  expect(usage.rows[0].units).toBe(2);
});

it("resumes a failed import through either URL without duplicate issues, counters or usage", async () => {
  await owner.query("GRANT INSERT, SELECT(id) ON issue TO " + role);
  // The issue index trigger upserts the transaction's change marker.
  await owner.query(
    "GRANT INSERT, UPDATE(workspace_id,change_xid,changed_at), SELECT(entity_id,entity_type,workspace_id,change_xid,changed_at) ON search_index_change TO " +
      role,
  );
  const prefix = "import-" + randomUUID();
  const rows = Array.from({ length: 27 }, (_, i) => ({
    id: "T-" + i,
    title: prefix + "-" + i,
  }));
  const source = {
    templateName: "Sprint",
    sourceId: "team",
    sourceFormat: "json",
    content: JSON.stringify([
      ...rows,
      rows[0],
      { id: "bad", title: "" },
      { ...rows[1], title: "changed" },
    ]),
  };
  const create = (key: string) => onboard.POST(request("POST", source, a, key));
  const init = await Promise.all([
    create("work"),
    onboardAlias.POST(request("POST", source, a, "work")),
  ]);
  expect(init.map((r) => r.status).sort()).toEqual([200, 201]);
  const { record } = await init[0]!.json();
  expect(record.payload.invalidRows).toEqual([29]);
  expect(
    (
      await onboard.POST(
        request("POST", { ...source, sourceId: "wrong" }, a, "work"),
      )
    ).status,
  ).toBe(409);
  const matches = async () =>
    (
      await owner.query(
        "SELECT id FROM issue WHERE workspace_id=$1 AND title LIKE $2",
        [a, prefix + "%"],
      )
    ).rows;
  const counter = async () =>
    (await owner.query("SELECT issue_counter FROM workspace WHERE id=$1", [a]))
      .rows[0].issue_counter;
  const baseline = await counter();
  const next = (version: number, ws = a, id = record.id) =>
    request(
      "PATCH",
      { schemaVersion: 1, action: "resume", id, expectedVersion: version },
      ws,
    );
  expect((await matches()).length).toBe(0);
  expect((await onboardAlias.PATCH(next(1, b))).status).toBe(404);
  const first = await onboard.PATCH(next(1));
  expect(first.status).toBe(200);
  expect((await first.json()).record.payload.importedItemCount).toBe(25);
  expect((await matches()).length).toBe(25);
  expect(await counter()).toBe(baseline + 25);
  const jobs = (await (await onboardAlias.GET(request("GET"))).json()).records;
  expect(jobs).toHaveLength(1);
  expect(jobs[0].payload.cursor).toBe(25);
  expect(jobs[0].payload.pending).toBeUndefined();
  await owner.query(
    "REVOKE INSERT ON agentic_human_batch4_usage_ledger FROM " + role,
  );
  try {
    expect((await onboard.PATCH(next(2))).status).toBe(503);
  } finally {
    await owner.query(
      "GRANT INSERT ON agentic_human_batch4_usage_ledger TO " + role,
    );
  }
  expect((await matches()).length).toBe(25);
  expect(await counter()).toBe(baseline + 25);
  const retried = await Promise.all([
    onboard.PATCH(next(2)),
    onboardAlias.PATCH(next(2)),
  ]);
  expect(retried.map((r) => r.status).sort()).toEqual([200, 409]);
  const final = (await retried.find((r) => r.ok)!.json()).record;
  expect(final.status).toBe("partial");
  expect(final.payload).toMatchObject({
    cursor: 30,
    importedItemCount: 27,
    failed: 2,
    duplicates: 1,
    progressPercent: 100,
  });
  expect(
    final.payload.results.slice(-3).map((r: { outcome: string }) => r.outcome),
  ).toEqual(["duplicate", "INVALID_ROW", "SOURCE_CHANGED"]);
  expect(final.payload.results[27].issueId).toBe(
    final.payload.results[0].issueId,
  );
  expect((await matches()).map((v) => v.id).sort()).toEqual(
    final.payload.results
      .slice(0, 27)
      .map((r: { issueId: string }) => r.issueId)
      .sort(),
  );
  expect((await onboardAlias.PATCH(next(3))).status).toBe(409);
  const again = await Promise.all([create("copy"), create("retry")]);
  const jobs2 = await Promise.all(
    again.map(async (response) => (await response.json()).record),
  );
  const repeated = await Promise.all(
    jobs2.map((job) => onboard.PATCH(next(1, a, job.id))),
  );
  for (const res of repeated)
    expect((await res.json()).record.payload.duplicates).toBe(25);
  expect((await matches()).length).toBe(27);
  expect(await counter()).toBe(baseline + 27);
  expect(
    (
      await owner.query(
        "SELECT sum(units_consumed)::int AS n FROM agentic_human_batch4_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F19'",
        [a],
      )
    ).rows[0].n,
  ).toBe(27);
  expect(
    (await (await onboard.GET(request("GET", undefined, b))).json()).records,
  ).toEqual([]);
  expect(await (await onboard.GET(request("GET"))).text()).not.toContain(
    prefix,
  );
  await owner.query("REVOKE INSERT, SELECT(id) ON issue FROM " + role);
  await owner.query("REVOKE ALL ON search_index_change FROM " + role);
}, 20000);

it("uses the HTTP retry key in batch 16 and charges just once per distinct create", async () => {
  const handlers = createBatch16Handlers("R11-F76");
  const body = {
    orgSlug: "r11-test", periodLabel: "2026-12",
    mergedPrCount: 20, revertedPrCount: 2, totalSpendUsd: 11,
  };
  const submit = (key: string) => handlers.POST(request("POST", body, a, key));
  expect((await submit("invoice-A")).status).toBe(201);
  expect((await submit("invoice-A")).status).toBe(200);
  expect((await submit("invoice-B")).status).toBe(201);
  const rows = await owner.query(
    "SELECT units FROM agentic_human_batch16_usage_ledger WHERE tenant_id=$1 ORDER BY units", [a],
  );
  expect(rows.rows.map(row => row.units)).toEqual([0, 1, 1]);
});

it("denies writes as soon as a membership is revoked", async () => {
  await owner.query("DELETE FROM member WHERE user_id=$1 AND workspace_id=$2", [user, b]);
  try {
    expect((await api.POST(request("POST", task, b, "denied"))).status).toBe(401);
    expect((await owner.query(`SELECT * FROM ${feature} WHERE tenant_id=$1`, [b])).rowCount).toBe(0);
  } finally {
    await owner.query("INSERT INTO member (workspace_id,user_id,role) VALUES ($1,$2,'owner')", [b,user]);
  }
});

it("reads a real workspace through every batch and rejects a foreign workspace", async () => {
  const handlers = [
    createBatch1RouteHandlers("f01"),
    createBatch2RouteHandlers("f06"),
    createBatch3RouteHandlers("f11"),
    createBatch4RouteHandlers("f16"),
    createBatch5RouteHandlers("f21"),
    createBatch6RouteHandlers("f26"),
    createBatch7RouteHandlers("f31"),
    createBatch8RouteHandlers("f36"),
    createBatch9RouteHandlers("f41"),
    createBatch10RouteHandlers("f46"),
    createBatch11RouteHandlers("f51"),
    createBatch12RouteHandlers("R11-F56"),
    createBatch13RouteHandlers("R11-F61"),
    createBatch14RouteHandlers("R11-F66"),
    createBatch15Handlers("R11-F71"),
    createBatch16Handlers("R11-F76"),
  ];
  for (const [index, handler] of handlers.entries()) {
    const response = await handler.GET(request("GET"));
    expect(response.status, "batch " + (index + 1)).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const denied = await handler.GET(request("GET", undefined, randomUUID()));
    expect([401, 403], "batch " + (index + 1)).toContain(denied.status);
  }
});

it("fences a lost lease, assigns once and bills one enqueue through both routes", async () => {
  const main = await import("../app/api/v2/r11/task-board/route");
  const alias = await import("../app/api/v2/agentic_human/multi-agent-daemon-task-board/route");
  const {canonicalChecksum} = await import("../lib/r11/crypto");
  const job = {...task, maxConcurrency:1, agentPool:"recovery"};
  const queue = (pool:string) => new Request("https://app.example.test/?pool=" + pool,
    {headers:{"x-api-key":token, "x-workspace-id":a}});
  const stream = queue("recovery");
  stream.headers.set("accept", "text/event-stream");
  const events = await main.GET(stream);
  expect(events.status).toBe(200);
  const feed = events.body!.getReader();
  expect(new TextDecoder().decode((await feed.read()).value)).toContain('"items":[]');
  const post = await main.POST(request("POST", job, a, "lease-job"));
  expect(post.status).toBe(201);
  expect(new TextDecoder().decode((await feed.read()).value)).toContain("event: refresh");
  expect((await feed.read()).done).toBe(true);
  expect((await (await alias.GET(queue("recovery"))).json()).items).toHaveLength(1);
  expect((await (await main.GET(queue("other"))).json()).items).toHaveLength(0);
  const {item:{id}} = await post.json();
  expect((await alias.POST(request("POST", {...job, estimatedUnits:52}, a, "lease-job"))).status).toBe(409);
  const claim = {id,schemaVersion:1,expectedVersion:1,action:"claim",workerId:"alpha"};
  const patch = (op:unknown, key:string, workspace=a) => request("PATCH",op,workspace,key);
  expect((await main.PATCH(patch(claim,"foreign",b))).status).toBe(404);
  const result = await alias.PATCH(patch(claim,"take"));
  expect(result.status).toBe(200);
  const {leaseToken,item} = await result.json();
  expect(item.status).toBe("active");
  expect((await (await alias.GET(queue("recovery"))).json()).items).toHaveLength(0);
  expect((await (await main.PATCH(patch(claim,"take"))).json()).leaseToken).toEqual(leaseToken);
  expect(await (await main.GET(request("GET"))).text()).not.toContain(leaseToken);
  const second = (await (await main.POST(request("POST",job,a,"another-task"))).json()).item;
  expect((await alias.PATCH(patch({...claim,id:second.id},"over"))).status).toBe(429);
  expect((await main.DELETE(request("DELETE",{id}))).status).toBe(409);
  const renew = {...claim,expectedVersion:2,action:"renew",leaseToken};
  expect((await alias.PATCH(patch({...renew,workerId:"other"},"fake"))).status).toBe(403);
  const extended = await main.PATCH(patch(renew,"extend"));
  expect(extended.status).toBe(200);
  const {item:active} = await extended.json();
  expect(active.version).toBe(3);
  // Advance this fixture to a missed heartbeat. The server still uses its database clock.
  const payloadJson = {...active.payloadJson, lease:{...active.payloadJson.lease, expiresAt:1}};
  const sum = canonicalChecksum({featureId:"R11-F02",tenantId:a,recordId:id,
    status:"active",prevChecksum:null,payloadJson,version:3});
  await owner.query("UPDATE " + feature + " SET payload_json=$1, audit_checksum=$2 WHERE id=$3",[payloadJson,sum,id]);
  const late = {...renew,expectedVersion:3,action:"complete"};
  expect((await main.PATCH(patch(late,"late"))).status).toBe(409);
  const recovery = {...claim,expectedVersion:3};
  const pair = await Promise.all([main.PATCH(patch({...recovery, workerId:"beta"},"b1")),
    alias.PATCH(patch({...recovery,workerId:"gamma"},"g1"))]);
  expect(pair.map(x=>x.status).sort()).toEqual([200,409]);
  const winner = await pair.find(r=>r.ok)!.json();
  const finish = {...late,expectedVersion:4,workerId:winner.item.payloadJson.lease.workerId};
  expect((await main.PATCH(patch(finish,"old-token"))).status).toBe(403);
  const done = await alias.PATCH(patch({...finish,leaseToken:winner.leaseToken},"done"));
  expect((await done.json()).item.status).toBe("completed");
  expect((await owner.query("SELECT units_consumed FROM " + ledger + " WHERE resource_id=$1",[id])).rows)
    .toEqual([{units_consumed:7}]);
});
it("recovers one real worker killed after claim without charging twice",async()=>{
 const {spawn}=await import("node:child_process");
 const {once}=await import("node:events");
 const {setTimeout:after}=await import("node:timers/promises");
 const main=await import("../app/api/v2/r11/task-board/route");
 const {runBoardTask}=await import("../lib/r11/batch1/task-worker.mjs");
 const enqueue=await main.POST(request("POST",{...task,agentPool:"crash",maxConcurrency:1},a,"kill-one"));
 expect(enqueue.status).toBe(201);
 const {item:{id}}=await enqueue.json();
 // IPC is just the transport. All reads and mutations go through the real
 // authenticated HTTP handlers, Redis and the application's restricted DB role.
 const transport=async(url:URL, init:RequestInit)=>{
  const req=new Request(url,init);
  return req.method==="GET"?main.GET(req):main.PATCH(req);
 };
 const config={origin:"https://app.example.test",workspace:a,apiKey:token,pool:"crash"};
 const script=`
  import {runBoardTask} from "./lib/r11/batch1/task-worker.mjs";
  process.once("message",async config=>{
   const fetcher=(url,init)=>new Promise(resolve=>{
    process.once("message",m=>resolve(Response.json(m.body,{status:m.status})));
    process.send({url:url.href,init:{...init,signal:undefined}});
   });
   await runBoardTask({...config,workerId:"first",fetcher,handle:async({id})=>{
    process.send({claimed:id});
    return new Promise(()=>{});
   }});
  });`;
 const child=spawn(process.execPath,["--input-type=module","-e",script],{env:{NODE_ENV:"test"},stdio:["ignore","ignore","inherit","ipc"]});
 try{
  const assigned=new Promise<void>((resolve,reject)=>{
   child.once("error",reject);
   child.once("exit",()=>reject(Error("Worker exited before acquiring a lease")));
   child.on("message",async(m:{claimed?:string;url:string;init:RequestInit})=>{
    try{
     if(m.claimed){expect(m.claimed).toBe(id);resolve();return;}
     const response=await transport(new URL(m.url),m.init);
     child.send({status:response.status,body:await response.json()});
    }catch(e){reject(e)}
   });
  });
  child.send(config);
  await assigned;
  const exit=once(child,"exit");
  child.kill("SIGKILL");
  await exit;
  const handle=vi.fn();
  const run=(workerId:string)=>runBoardTask({...config,workerId,handle,fetcher:transport});
  expect(await run("early")).toBe("empty");
  // Use the actual database lease deadline, with no clock or row mutation.
  const {rows}=await owner.query("SELECT (payload_json->'lease'->>'expiresAt')::bigint-floor(extract(epoch from clock_timestamp())*1000) AS remaining FROM "+feature+" WHERE id=$1",[id]);
  await after(Number(rows[0].remaining)+50);
  const outcomes=await Promise.all([run("second"),run("third")]);
  expect(outcomes.filter(x=>x==="completed")).toHaveLength(1);
  expect(handle).toHaveBeenCalledTimes(1);
  expect(handle).toHaveBeenCalledWith(expect.objectContaining({id,fence:3}));
  expect((await owner.query("SELECT status,version FROM "+feature+" WHERE id=$1",[id])).rows).toEqual([{status:"completed",version:4}]);
  expect((await owner.query("SELECT units_consumed FROM "+ledger+" WHERE resource_id=$1",[id])).rows).toEqual([{units_consumed:7}]);
 }finally{
  if(!child.killed)child.kill("SIGKILL");
 }
},60000);
async function measureBoardBurst(tenant: ReturnType<typeof randomUUID>) {
  const main=await import("../app/api/v2/r11/task-board/route");
  const alias=await import("../app/api/v2/agentic_human/multi-agent-daemon-task-board/route");
  const workers=4;
  const attempts=Array.from({length:workers*5},(_,i)=>i);
  const started=performance.now();
  const enqueue=await Promise.all(attempts.map(async i=>{
    const slot=i%workers;
    const body={...task,taskTitle:"slot-"+slot,agentPool:"burst",maxConcurrency:workers};
    const response=await (i%2?main:alias).POST(request("POST",body,tenant,"burst-"+slot));
    expect([200,201]).toContain(response.status);
    return (await response.json()).item;
  }));
  const ids=enqueue.slice(0,workers).map(x=>x.id);
  expect(new Set(ids).size).toBe(workers);
  for(const i of attempts){
    expect(enqueue[i].id).toBe(ids[i%workers]);
    expect(enqueue[i].auditChecksum).toBe(enqueue[i%workers].auditChecksum);
  }
  const results=await Promise.all(attempts.map(async i=>{
    const body={id:ids[i%workers],schemaVersion:1,workerId:"worker-"+i,action:"claim",expectedVersion:1};
    const r=await (i%2?alias:main).PATCH(request("PATCH",body,tenant,"attempt-"+i));
    if(r.status===409)return null;
    expect(r.status).toBe(200);
    return {...body,action:"complete",expectedVersion:2,leaseToken:(await r.json()).leaseToken};
  }));
  const won=results.filter(r=>r!==null);
  expect(won).toHaveLength(workers);
  expect(new Set(won.map(x=>x.id))).toEqual(new Set(ids));
  const finished=await Promise.all(won.map(op=>main.PATCH(request("PATCH",op,tenant,"finish-"+op.workerId))));
  expect(finished.map(x=>x.status)).toEqual([200,200,200,200]);
  const duration=performance.now()-started;
  const bills=await owner.query("SELECT resource_id, units_consumed FROM "+ledger+" WHERE tenant_id=$1 AND resource_id=ANY($2::text[])",[tenant,ids]);
  expect(bills.rows).toHaveLength(4);
  expect(new Set(bills.rows.map(x=>x.resource_id))).toEqual(new Set(ids));
  expect(bills.rows.every(x=>x.units_consumed===7)).toBe(true);
  return duration;
}

it("keeps five contenders per slot deterministic across independent workspaces", async () => {
  // Each run uses the same operation keys. Leases, responses and the one
  // charge per slot must stay isolated even when pools share a name.
  const timings: number[] = [];
  const batches = 25;
  let peak = process.memoryUsage.rss();
  for (let i = 0; i < batches; i++) {
    const tenant = randomUUID();
    await owner.query("INSERT INTO workspace (id, name, slug) VALUES ($1, 'Burst', $2)", [tenant, tenant]);
    try {
      await owner.query("INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [tenant, user]);
      timings.push(await measureBoardBurst(tenant));
      peak = Math.max(peak, process.memoryUsage.rss());
    } finally {
      await owner.query("DELETE FROM " + ledger + " WHERE tenant_id=$1", [tenant]);
      await owner.query("DELETE FROM " + feature + " WHERE tenant_id=$1", [tenant]);
      await owner.query("DELETE FROM member WHERE workspace_id=$1", [tenant]);
      await owner.query("DELETE FROM workspace WHERE id=$1", [tenant]);
    }
  }
  timings.sort((x, y) => x - y);
  console.info("F02 burst", { batches, p95: timings[Math.ceil(0.95 * batches) - 1], peak });
}, 60000);

it("serializes replay appends across both route names and rejects forged, stale or rewritten events", async () => {
  const body = { runId: "test-run", schemaVersion: 1, stepSummary: "Inspect receipt", expectedVersion: 0 };
  const note = (payload: unknown, key: string) => request("POST", payload, a, key);
  expect((await replay.POST(note({ ...body, prevChecksum: "GENESIS" }, "new"))).status).toBe(400);
  expect((await replay.POST(note({ ...body, kind: "daemon" }, "new"))).status).toBe(400);
  expect((await replayAlias.POST(note({ ...body, schemaVersion: 2 }, "new"))).status).toBe(400);
  const results = await Promise.all([replay.POST(note(body, "new")), replayAlias.POST(note(body, "new"))]);
  expect(results.map((response) => response.status).sort()).toEqual([200, 201]);
  expect((await replay.POST(note({ ...body, stepSummary: "changed" }, "new"))).status).toBe(409);
  expect((await replayAlias.POST(note(body, "stale"))).status).toBe(409);
  const parallel = await Promise.all([replay, replayAlias].map((handler, index) =>
    handler.POST(note({ runId: body.runId, stepSummary: "note " + index }, "event-" + index))));
  expect(parallel.map((response) => response.status)).toEqual([201, 201]);
  const { items } = await (await replayAlias.GET(request("GET"))).json();
  expect(items).toHaveLength(3);
  expect(items.map((event: { version: number }) => event.version)).toEqual([3, 2, 1]);
  expect(items[2].prevChecksum).toBe("GENESIS");
  expect(items[1].prevChecksum).toBe(items[2].auditChecksum);
  expect(items[0].prevChecksum).toBe(items[1].auditChecksum);
  expect(items[0].auditChecksum).toMatch(/^[a-f0-9]{64}$/);
  expect((await (await replay.GET(request("GET", undefined, b))).json()).items).toEqual([]);
  const stream = request("GET");
  stream.headers.set("accept", "text/event-stream");
  expect(await (await replay.GET(stream)).text()).toContain(items[0].auditChecksum);
  for (const handler of [replay, replayAlias]) {
    expect((await handler.DELETE(request("DELETE", { id: items[0].id }))).status).toBe(405);
    expect((await handler.PATCH(request("PATCH", { id: items[0].id, expectedVersion: 3, status: "edited" }))).status).toBe(405);
  }
  for (const sql of [
    "DELETE FROM agentic_human_core_f04_state_f04 WHERE id=$1",
    "UPDATE agentic_human_core_f04_state_f04 SET audit_checksum='rewritten' WHERE id=$1",
  ]) {
    await expect(owner.query(sql, [items[0].id])).rejects.toMatchObject({ code: "42501" });
  }
  const fresh = new Pool({ connectionString: url });
  try {
    expect((await fresh.query("SELECT r11_replay_digest(t) AS digest FROM agentic_human_core_f04_state_f04 t WHERE id=$1", [items[0].id])).rows[0].digest).toBe(items[0].auditChecksum);
  } finally {
    await fresh.end();
  }
});

it("replays ordered heartbeats, wakes a second editor and expires only the stale cursor",async()=>{
 const main=await import("../app/api/v2/r11/co-editing-presence/route");
 const alias=await import("../app/api/v2/agentic_human/live-human-agent-co-editing-presence/route");
 const first={roomId:"room-main",sessionId:"alpha",cursorOffset:12,tick:1,vectorClock:{alpha:1}};
 const post=(body:unknown,key:string)=>request("POST",body,a,key);
 expect((await main.POST(post({...first,roomId:"doc-"+randomUUID()},"private"))).status).toBe(403);
 const leave=(sessionId:string,tick:number)=>request("DELETE",{sessionId,tick,roomId:"room-main"},a,"exit-"+sessionId);
 expect((await alias.DELETE(leave("late",2))).status).toBe(201);
 expect((await main.POST(post({...first,sessionId:"late"},"overtaken"))).status).toBe(409);
 expect((await main.POST(post(first,"one"))).status).toBe(201);
 expect((await (await alias.POST(post(first,"one"))).json()).idempotentReplay).toBe(true);
 expect((await alias.POST(post({...first,tick:2},"one"))).status).toBe(409);
 expect((await (await alias.GET(request("GET",undefined,b))).json()).items).toEqual([]);
 const stream=request("GET");
 stream.headers.set("accept","text/event-stream");
 const response=await main.GET(stream);
 expect(response.headers.get("content-type")).toMatch(/event-stream/);
 const reader=response.body!.getReader();
 const read=async()=>new TextDecoder().decode((await reader.read()).value);
 expect(await read()).toContain('"sessionId":"alpha"');
 const beta={...first,sessionId:"beta",vectorClock:{beta:1}};
 expect((await alias.POST(post(beta,"two"))).status).toBe(201);
 expect(await read()).toContain("event: refresh");
 expect((await reader.read()).done).toBe(true);
 expect((await main.POST(post({...beta,tick:2,cursorOffset:7},"move"))).status).toBe(200);
 expect((await alias.POST(post(beta,"stale"))).status).toBe(409);
 const current=async()=> (await (await main.GET(request("GET"))).json()).items;
 expect(await current()).toHaveLength(2);
 await owner.query("UPDATE agentic_human_core_f03_state_f03 SET updated_at=now()-interval '1 minute' WHERE tenant_id=$1 AND payload_json->>'sessionId'='alpha'",[a]);
 expect(await current()).toEqual([expect.objectContaining({sessionId:"beta",cursorOffset:7,vectorClock:{beta:2}})]);
 expect((await main.DELETE(leave("beta",3))).status).toBe(200);
 expect((await main.POST(post({...beta,tick:4},"ghost"))).status).toBe(409);
 expect(await current()).toEqual([]);
});

it("attributes document presence only to the task actor returned by Go and rechecks revocation", async () => {
  const main = await import("../app/api/v2/r11/co-editing-presence/route");
  const alias = await import("../app/api/v2/agentic_human/live-human-agent-co-editing-presence/route");
  const doc = randomUUID(), agent = randomUUID(), taskToken = "mat_" + randomUUID();
  const roomId = "doc-" + doc;
  const call = (post?: object, key = "agent") => new Request("https://app.example.test/?roomId=" + roomId, {
    method: post ? "POST" : "GET",
    headers: { authorization: "Bearer " + taskToken, "x-workspace-id": a, "idempotency-key": key,
      "x-agent-id": randomUUID(), "x-actor-source": "member" },
    body: post && JSON.stringify(post),
  });
  const step = { schemaVersion: 1, roomId, sessionId: "agent", tick: 1, cursorOffset: 8, vectorClock: { agent: 1 } };
  vi.stubEnv("REMOTE_API_URL", "https://go.example.test");
  let revoked = false, target = a;
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    expect(String(url)).toBe("https://go.example.test/api/docs/" + doc + "/collab-ticket");
    expect(options?.redirect).toBe("error");
    const headers = new Headers(options?.headers);
    expect(headers.has("x-agent-id")).toBe(false);
    expect(headers.has("x-actor-source")).toBe(false);
    expect(headers.get("authorization")).toBe("Bearer " + taskToken);
    if (revoked) return new Response(null, {status:401});
    return Response.json({enabled:true, document:"doc:" + doc, token:"temporary",
      taskActor:{userId:user, workspaceId:target, agentId:agent}});
  });
  try {
    const mixed = call(step);
    mixed.headers.set("x-api-key", token);
    expect((await main.POST(mixed)).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
    expect((await main.POST(call({...step,roomId:"doc-"+randomUUID()}))).status).toBe(403);
    target=b;
    expect((await alias.POST(call(step))).status).toBe(403);
    target=a;
    expect((await main.POST(call(step))).status).toBe(201);
    expect((await alias.POST(call(step))).status).toBe(200);
    const seen=await (await alias.GET(call())).json();
    expect(seen.items).toEqual([expect.objectContaining({actorId:"agent/"+agent,actorType:"agent",cursorOffset:8})]);
    expect(JSON.stringify(seen)).not.toContain(taskToken);
    revoked=true;
    expect((await main.GET(call())).status).toBe(401);
    expect((await alias.POST(call({...step,tick:2},"retry"))).status).toBe(401);
  } finally {
    network.mockRestore();
  }
});

it("requires a fresh document ticket, deduplicates checkpoints and hides private rooms", async () => {
  const primary = await import("../app/api/v2/r11/sync-hub/route");
  const alias = await import("../app/api/v2/agentic_human/yjs-hocuspocus-shared-crdt-sync-hub/route");
  const roomId = randomUUID();
  const document = "doc:" + roomId;
  const input = { schemaVersion: 1, roomId, documentTitle: "Demo", nodes: ["prepare", "store"],
    edges: [{ from: "prepare", to: "store" }] };
  const send = (method: string, body?: object, workspace = a) =>
    new Request("https://app.example.test/?roomId=" + roomId, {
      method, headers: {"x-workspace-id": workspace, "idempotency-key": "doc-write", "x-csrf-token":"session-proof", cookie: "multica_auth=session; unrelated=private"},
      body: body ? JSON.stringify(body) : undefined,
    });
  let allowed = true;
  let writes = 0;
  let unavailable = false;
  vi.stubEnv("REMOTE_API_URL", "https://go.example.test");
  vi.stubEnv("R11_COLLAB_ORIGIN", "https://collab.example.test");
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    const headers = new Headers(options?.headers);
    expect(options?.redirect).toBe("error");
    if (String(url) === "https://go.example.test/api/me") return Response.json({id: user});
    if (String(url) === "https://go.example.test/api/docs/" + roomId + "/collab-ticket") {
      expect(headers.get("cookie")).toBe("multica_auth=session");
      expect(headers.get("x-csrf-token")).toBe("session-proof");
      if (!allowed || headers.get("x-workspace-id") !== a) return new Response(null, {status: 403});
      return Response.json({enabled:true, token:"temporary", document});
    }
    expect(String(url)).toBe("https://collab.example.test/internal/checkpoint");
    expect(headers.has("cookie")).toBe(false);
    expect(headers.has("x-csrf-token")).toBe(false);
    expect(headers.get("authorization")).toBe("Bearer temporary");
    expect(headers.get("x-document")).toBe(document);
    writes++;
    if (unavailable) return new Response(null, {status: 503});
    return Response.json({document, revision:9, bytes:42, stateSha256:"f".repeat(64), stateVectorHex:"0102"});
  });
  try {
    const missing=send("GET"); missing.headers.delete("x-csrf-token");
    expect((await primary.GET(missing)).status).toBe(403);
    expect((await primary.POST(send("POST", {...input, stateVectorHex:"0102"}))).status).toBe(400);
    expect((await primary.POST(send("POST", {...input, edges:[{from:"store",to:"store"}]}))).status).toBe(400);
    expect((await primary.POST(send("POST", input, b))).status).toBe(403);
    const stream = send("GET");
    stream.headers.set("accept","text/event-stream");
    const response = await primary.GET(stream);
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const decode = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await decode()).toContain('"items":[]');
    const pair = await Promise.all([primary.POST(send("POST",input)),alias.POST(send("POST",input))]);
    expect(pair.map(w=>w.status).sort()).toEqual([200,201]);
    expect(writes).toBe(1);
    expect(await decode()).toContain("event: refresh");
    expect((await reader.read()).done).toBe(true);
    const seen = await (await alias.GET(send("GET"))).json();
    expect(seen.items[0].payloadJson).toMatchObject({revision:9,stateVectorHex:"0102",stateSha256:"f".repeat(64)});
    expect(JSON.stringify(seen)).not.toContain("temporary");
    const id = seen.items[0].id;
    expect(await (await primary.GET(request("GET"))).text()).not.toContain(id);
    expect((await primary.POST(send("POST",{...input,documentTitle:"Changed"}))).status).toBe(409);
    expect((await primary.PATCH(send("PATCH",{id,status:"completed",expectedVersion:1}))).status).toBe(409);
    expect((await alias.DELETE(send("DELETE",{id}))).status).toBe(409);
    unavailable = true;
    const retry = () => {
      const req = send("POST", input);
      req.headers.set("idempotency-key","recovery");
      return req;
    };
    const start = performance.now();
    const failed = await primary.POST(retry());
    console.info("F01 fallback ms", performance.now() - start);
    expect(failed.status).toBe(503);
    expect(failed.headers.get("retry-after")).toBe("1");
    expect(await failed.json()).toMatchObject({
      error:{code:"OWN06_PROVIDER_UNAVAILABLE",retryable:true,degraded_fallback_used:true},
      lastVerified:{id, payloadJson:{revision:9}},
    });
    expect(writes).toBe(5);
    expect((await (await alias.GET(send("GET"))).json()).items).toHaveLength(1);
    unavailable = false;
    expect((await alias.POST(retry())).status).toBe(201);
    expect((await primary.POST(retry())).status).toBe(200);
    allowed = false;
    expect((await alias.GET(send("GET"))).status).toBe(403);
    expect((await primary.POST(send("POST",input))).status).toBe(403);
    expect(writes).toBe(6);
  } finally {
    network.mockRestore();
  }
});

it("authorizes F22 room snapshots on both URLs and commits one charge with the proof", async () => {
  let aclRevision = 1;
  let omitRevision = false;
  let unversionedTickets = 0;
  let rotateAccess = false;
  const primary = await import("../app/api/v2/r11/crdt-multiplayer/route");
  const alias = await import("../app/api/v2/agentic_human/r11-crdt-multiplayer-co-editing-presence/route");
  const roomId = randomUUID();
  const other = randomUUID();
  const document = "doc:" + roomId;
  const input = { schemaVersion: 1, roomId };
  const send = (method: string, body?: object, workspace = a, key = "save") =>
    new Request("https://app.example.test/?roomId=" + roomId, {
      method, headers: { "x-workspace-id": workspace, "idempotency-key": key, "x-csrf-token": "proof",
        cookie: "multica_auth=session; unrelated=private" },
      body: body ? JSON.stringify(body) : undefined,
    });
  let allowed = true;
  let writes = 0;
  let mode = "ok";
  const table = "agentic_human_batch5_usage_ledger";
  const count = async () => (await owner.query(
    "SELECT count(*)::int AS n FROM agentic_human_batch5_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F22' AND operation='POST'", [a]
  )).rows[0].n;
  vi.stubEnv("REMOTE_API_URL", "https://go.example.test");
  vi.stubEnv("R11_COLLAB_ORIGIN", "https://collab.example.test");
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    const headers = new Headers(options?.headers);
    expect(options?.redirect).toBe("error");
    if (String(url) === "https://go.example.test/api/me") return Response.json({ id: user });
    for (const id of [roomId, other]) {
      if (String(url) !== "https://go.example.test/api/docs/" + id + "/collab-ticket") continue;
      expect(headers.get("cookie")).toBe("multica_auth=session");
      expect(headers.get("x-csrf-token")).toBe("proof");
      if (!allowed || headers.get("x-workspace-id") !== a) return new Response(null, { status: 403 });
      if (omitRevision) unversionedTickets++;
      return Response.json({ enabled: true, token: "temporary", aclRevision: omitRevision ? undefined : aclRevision, document: "doc:" + id });
    }
    expect(String(url)).toBe("https://collab.example.test/internal/checkpoint");
    expect(headers.has("cookie")).toBe(false);
    expect(headers.has("x-csrf-token")).toBe(false);
    expect(headers.get("authorization")).toBe("Bearer temporary");
    expect(headers.get("x-document")).toBe(document);
    writes++;
    if (mode === "offline") return new Response(null, { status: 503 });
    if (rotateAccess) aclRevision++;
    if (mode === "revoked") allowed = false;
    if (mode === "busy") return new Response(null, { status: 409 });
    return Response.json({ document: mode === "wrong" ? "doc:" + other : document,
      revision: 7, bytes: 82, stateSha256: "a".repeat(64), stateVectorHex: "010203" });
  });
  try {
    const missing = send("GET");
    missing.headers.delete("x-csrf-token");
    expect((await primary.GET(missing)).status).toBe(403);
    expect((await primary.POST(send("POST", { ...input, localClock: {} }))).status).toBe(400);
    expect((await primary.POST(send("POST", input, b))).status).toBe(403);
    const stream = send("GET");
    stream.headers.set("accept", "text/event-stream");
    const reader = (await primary.GET(stream)).body!.getReader();
    const decode = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await decode()).toContain('"items":[]');
    const pair = await Promise.all([primary.POST(send("POST", input)), alias.POST(send("POST", input))]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 201]);
    expect(await decode()).toContain("event: refresh");
    expect((await reader.read()).done).toBe(true);
    expect(writes).toBe(1);
    expect(await count()).toBe(1);
    const listing = await (await alias.GET(send("GET"))).json();
    expect(listing.records).toHaveLength(1);
    const { id } = listing.records[0];
    expect(listing.records[0].payload).toMatchObject({ revision: 7, stateVectorHex: "010203", document });
    expect(JSON.stringify(listing)).not.toMatch(/temporary|idempotencyKey|activeEditors/);
    expect((await alias.POST(send("POST", { ...input, roomId: other }))).status).toBe(409);
    const update = { ...input, id, expectedVersion: 1, status: "archived" };
    expect((await alias.PATCH(send("PATCH", { ...update, roomId: other }))).status).toBe(404);
    expect((await primary.PATCH(send("PATCH", { ...update, payloadPatch: {} }))).status).toBe(400);
    expect((await alias.PATCH(send("PATCH", update))).status).toBe(200);
    expect((await primary.PATCH(send("PATCH", update))).status).toBe(409);
    const retry = () => send("POST", input, a, "retry");
    mode = "offline";
    const degraded = await alias.POST(retry());
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toMatchObject({ lastVerified: { id }, error: { degraded_fallback_used: true } });
    expect(writes).toBe(5);
    mode = "wrong";
    expect((await primary.POST(retry())).status).toBe(503);
    mode = "busy";
    expect((await alias.POST(retry())).status).toBe(409);
    mode = "ok";
    omitRevision = true;
    const previousWrites = writes;
    const missingRevision = await alias.POST(retry());
    expect(missingRevision.status).toBe(503);
    // The shared runtime masks upstream errors without a retry-after header.
    expect(await missingRevision.json()).toMatchObject({ error: { code: "SERVICE_UNAVAILABLE" } });
    expect(unversionedTickets).toBe(1);
    expect(writes).toBe(previousWrites);
    expect(await count()).toBe(1);
    omitRevision = false;
    rotateAccess = true;
    const changed = await primary.POST(retry());
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: { code: "DOCUMENT_ACCESS_CHANGED" } });
    expect(await count()).toBe(1);
    rotateAccess = false;
    mode = "revoked";
    expect((await primary.POST(retry())).status).toBe(403);
    expect((await primary.GET(send("GET"))).status).toBe(403);
    expect((await alias.POST(send("POST", input))).status).toBe(403);
    allowed = true;
    mode = "ok";
    await owner.query(`REVOKE INSERT ON ${table} FROM ${role}`);
    try {
      expect((await primary.POST(retry())).status).toBe(503);
    } finally {
      await owner.query(`GRANT INSERT ON ${table} TO ${role}`);
    }
    expect(await count()).toBe(1);
    expect((await (await alias.GET(send("GET"))).json()).records).toHaveLength(1);
    expect((await alias.POST(retry())).status).toBe(201);
    expect(await count()).toBe(2);
    expect((await primary.DELETE(send("DELETE", { ...input, id, expectedVersion: 1 }))).status).toBe(409);
    expect((await alias.DELETE(send("DELETE", { ...input, id, expectedVersion: 2 }))).status).toBe(200);
    expect((await primary.POST(send("POST", input))).status).toBe(409);
    expect((await (await primary.GET(send("GET"))).json()).records).toHaveLength(1);
  } finally {
    network.mockRestore();
    vi.stubEnv("REMOTE_API_URL", "");
    vi.stubEnv("R11_COLLAB_ORIGIN", "");
  }
});

it("isolates encrypted pair signals, rolls back a failed answer and ends on membership loss", async () => {
  const main = await import("../app/api/v2/r11/voice-pair-mode/route");
  const alias = await import("../app/api/v2/agentic_human/voice-screen-share-pair-mode/route");
  vi.stubEnv("R11_PAIR_WEBHOOK_WORKSPACES", a);
  vi.stubEnv("R11_PAIR_WEBHOOK_DELAY_MS", "60000");
  const guest = randomUUID(), guestKey = randomUUID();
  const hostSDP = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=ice-ufrag:privateHost\r\n";
  const guestSDP = hostSDP.replace("privateHost","privateGuest");
  const invite = {schemaVersion:1,action:"invite",mediaMode:"voice",peerId:guest,sdp:hostSDP};
  const send = (credential:string, key:string, body?:object, tenant=a, sessionId="") =>
    new Request("https://app.example.test/?pair=1&sessionId="+sessionId,{
      method: body?"POST":"GET",body:body?JSON.stringify(body):undefined,
      headers:{"x-api-key":credential,"x-workspace-id":tenant,"idempotency-key":key},
    });
  await owner.query('INSERT INTO "user" (id,name,email) VALUES ($1,\'Pair guest\',$2)',[guest,guest+"@example.test"]);
  try {
    await owner.query("INSERT INTO member(workspace_id,user_id,role) VALUES ($1,$2,'member')",[a,guest]);
    await owner.query("INSERT INTO personal_access_token(user_id,name,token_hash,token_prefix) VALUES ($1,'Guest',$2,'test')",[guest,sha256Hex(guestKey)]);
    expect((await main.POST(send(token,"invalid",{...invite,mediaMode:"voice+screen"}))).status).toBe(400);
    expect((await main.POST(send(token,"foreign",invite,b))).status).toBe(403);
    const pair=await Promise.all([main.POST(send(token,"invite",invite)),alias.POST(send(token,"invite",invite))]);
    expect(pair.map(r=>r.status).sort()).toEqual([200,201]);
    const [first,second]=await Promise.all(pair.map(r=>r.json()));
    const sessionId=first.sessionId;
    expect(first.event.id).toBe(second.event.id);
    expect(first.sdp).toBeUndefined();
    expect((await alias.POST(send(token,"invite",{...invite,sdp:guestSDP}))).status).toBe(409);
    const get=(cred=token,tenant=a)=>send(cred,"read",undefined,tenant,sessionId);
    expect((await alias.GET(get(token,b))).status).toBe(404);
    expect((await (await main.GET(get(guestKey))).json()).sdp).toBe(hostSDP);
    expect(await (await main.GET(request("GET"))).text()).not.toContain(sessionId);
    const stored=async()=> (await owner.query("SELECT * FROM agentic_human_core_f07_state_f07 WHERE id=$1",[sessionId])).rows[0];
    expect(JSON.stringify(await stored())).not.toContain("privateHost");
    const answer={schemaVersion:1,action:"answer",sessionId,sdp:guestSDP,expectedVersion:1};
    expect((await main.POST(send(token,"answer",answer))).status).toBe(403);
    await owner.query(`REVOKE INSERT ON agentic_human_batch2_usage_ledger FROM ${role}`);
    try {
      expect((await alias.POST(send(guestKey,"answer",answer))).status).toBe(503);
      expect((await stored()).version).toBe(1);
    } finally { await owner.query(`GRANT INSERT ON agentic_human_batch2_usage_ledger TO ${role}`); }
    const answered=await Promise.all([main.POST(send(guestKey,"answer",answer)),alias.POST(send(guestKey,"answer",answer))]);
    expect(answered.map(r=>r.status)).toEqual([200,200]);
    expect((await (await alias.GET(get())).json()).sdp).toBe(guestSDP);
    expect((await main.POST(send(guestKey,"other",answer))).status).toBe(409);
    const events=get();events.headers.set("accept","text/event-stream");
    const stream=await (await alias.GET(events)).text();
    expect(stream).toContain("com.kestrel.r11.voice_screen_share_pair_mode.v1");
    expect(stream).not.toContain("privateGuest");
    expect((await owner.query("SELECT units_consumed FROM agentic_human_batch2_usage_ledger WHERE tenant_id=$1 AND record_id=$2",[a,sessionId])).rows).toEqual([{units_consumed:1}]);
    await owner.query("DELETE FROM member WHERE user_id=$1",[guest]);
    expect((await alias.GET(get())).status).toBe(403);
    expect([401,403]).toContain((await main.GET(get(guestKey))).status);
    const leave={schemaVersion:1,action:"leave",sessionId,expectedVersion:2};
    expect((await alias.POST(send(token,"leave",leave))).status).toBe(200);
    expect((await main.POST(send(token,"leave",leave))).status).toBe(200);
    const closed=await stored();
    expect(closed.status).toBe("ended");
    expect(closed.payload_json.offer).toBeUndefined();
    expect(closed.payload_json.answer).toBeUndefined();
    const jobs="tenant_id=$1 AND idempotency_key LIKE 'pair/outbox/%'";
    const table="agentic_human_core_f07_state_f07";
    const queued=await owner.query("SELECT id,status,payload_json FROM "+table+" WHERE "+jobs,[a]);
    expect(queued.rows).toHaveLength(3);
    expect(JSON.stringify(queued.rows)).not.toMatch(/privateHost|privateGuest|sdp|offer|answer/i);
    expect((await main.GET(send(token,"read",undefined,a,queued.rows[0].id))).status).toBe(404);
    const webhookKey=randomUUID();
    const seen=new Set<string>();
    const received:string[]=[];
    const signatures:boolean[]=[];
    const http=createServer(async(req,res)=>{
      let body="";
      for await (const buf of req) body+=buf;
      const event=JSON.parse(body);
      signatures.push(req.headers["x-pair-signature"]==="sha256="+createHmac("sha256",webhookKey).update(body).digest("hex")&&
        req.headers["idempotency-key"]===event.id&&event.subject===a+"/"+sessionId);
      received.push(event.id);
      seen.add(event.id);
      // Model a lost acknowledgement after an idempotent receiver accepted the event.
      res.writeHead(received.length===1?503:204);res.end();
    });
    await new Promise<void>(resolve=>http.listen(0,"127.0.0.1",resolve));
    const pool=new Pool({connectionString:process.env.DATABASE_URL});
    try{
      const addr=http.address();
      if(!addr||typeof addr==="string")throw Error("Missing receiver");
      const config={workspace:a,endpoint:"http://127.0.0.1:"+addr.port,signingKey:process.env.R11_SIGNING_SECRET!,webhookKey};
      const worker=new PairDelivery(pool,config);
      expect((await worker.dispatch()).claimed).toBe(0);
      await owner.query("UPDATE "+table+" SET updated_at=now() WHERE "+jobs,[a]);
      expect((await new PairDelivery(pool,{...config,workspace:b}).dispatch()).claimed).toBe(0);
      const result=await Promise.all([worker.dispatch(),new PairDelivery(pool,config).dispatch()]);
      expect(result.reduce((s,r)=>s+r.sent,0)).toBe(2);
      expect(seen.size).toBe(3);
      await owner.query("UPDATE "+table+" SET updated_at=now() WHERE "+jobs+" AND status='pending'",[a]);
      expect((await worker.dispatch()).sent).toBe(1);
      expect(received).toHaveLength(4);
      expect(received[3]).toBe(received[0]);
      expect(signatures.every(Boolean)).toBe(true);
      expect(seen.size).toBe(3);
      expect((await worker.dispatch()).claimed).toBe(0);
      await owner.query("UPDATE "+table+" SET updated_at=now(), status='leased',audit_checksum='invalid' WHERE id=$1",[queued.rows[1].id]);
      expect(await worker.dispatch()).toMatchObject({claimed:1,sent:0});
      expect(received).toHaveLength(4);
    } finally {
      http.closeAllConnections(); http.close();
      await pool.end();
    }
  } finally {
    await owner.query("DELETE FROM personal_access_token WHERE user_id=$1",[guest]);
    await owner.query("DELETE FROM member WHERE user_id=$1",[guest]);
    await owner.query('DELETE FROM "user" WHERE id=$1',[guest]);
  }
});

it("isolates runtime namespaces, warm downloads and versioned updates through both workspace URLs", async () => {
  const primary = await import("../app/api/v2/r11/workspace-isolation/route");
  const alias = await import("../app/api/v2/agentic_human/enterprise-workspace-isolation/route");
  const input = { schemaVersion: 1, isolateName: "private", capabilities: ["tenant:export", "tenant:kv:read"] };
  const create = (tenant = a, body: object = input, key = "same-name") => request("POST", body, tenant, key);
  const download = (tenant: typeof a, id: string, version = 1) => new Request(
    "https://app.example.test/?export=" + id + "&version=" + version,
    {headers: request("GET", undefined, tenant).headers},
  );
  expect((await primary.POST(create(a,input,""))).status).toBe(400);
  expect((await alias.POST(create(a,{...input,tenantId:b}))).status).toBe(400);
  expect((await primary.POST(create(a,{...input,capabilities:["OTHER"]}))).status).toBe(400);
  const responses = await Promise.all([primary.POST(create()),alias.POST(create())]);
  expect(responses.map(r=>r.status).sort()).toEqual([200,201]);
  const {record:one} = await responses[0].json();
  const {record:two} = await (await alias.POST(create(b))).json();
  expect(one.id).not.toEqual(two.id);
  expect((await primary.POST(create(a,{...input,isolateName:"changed"}))).status).toBe(409);
  const file = await primary.GET(download(a,one.id));
  expect(file.status).toBe(200);
  expect(file.headers.get("cache-control")).toContain("no-store");
  const manifest = await file.json();
  expect(manifest).toMatchObject({tenantId:a, id:one.id, version:1, checksum:one.auditChecksum});
  expect(manifest.signature).toMatch(/^[a-f0-9]{64}$/);
  expect(manifest).not.toHaveProperty("idempotencyKey");
  expect(await (await alias.GET(download(a,one.id))).json()).toEqual(manifest);
  expect((await alias.GET(download(b,one.id))).status).toBe(403);
  expect((await (await primary.GET(download(b,two.id))).json()).namespace).not.toEqual(manifest.namespace);
  const mixed=download(a,one.id);
  mixed.headers.set("cookie","multica_auth=ambiguous");
  expect((await alias.GET(mixed)).status).toBe(403);
  const event = request("GET");
  event.headers.set("accept","text/event-stream");
  const stream = await (await alias.GET(event)).text();
  expect(stream).toContain(one.id);
  expect(stream).not.toContain(two.id);
  const patch={id:one.id,expectedVersion:1,status:"suspended"};
  expect((await alias.PATCH(request("PATCH",patch,b))).status).toBe(403);
  expect((await primary.PATCH(request("PATCH",{...patch,payloadPatch:{capabilities:["host:fs:read"]}}))).status).toBe(400);
  expect((await primary.PATCH(request("PATCH",patch))).status).toBe(200);
  expect((await alias.PATCH(request("PATCH",patch))).status).toBe(409);
  expect((await primary.GET(download(a,one.id))).status).toBe(409);
  expect((await alias.GET(download(a,one.id,2))).status).toBe(403);
  expect((await alias.DELETE(request("DELETE",{id:one.id,expectedVersion:1}))).status).toBe(409);
  const sql="SELECT units_consumed FROM agentic_human_batch2_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F08' AND operation='POST'";
  expect((await owner.query(sql,[a])).rows).toEqual([{units_consumed:1}]);
  await owner.query("UPDATE agentic_human_core_f08_state_f08 SET payload_json='{}' WHERE id=$1",[two.id]);
  expect((await primary.GET(download(b,two.id))).status).toBe(409);
  await owner.query("REVOKE INSERT ON agentic_human_batch2_usage_ledger FROM "+role);
  try {
    expect((await alias.POST(create(a,input,"rollback-f08"))).status).toBe(503);
    expect((await owner.query("SELECT 1 FROM agentic_human_core_f08_state_f08 WHERE tenant_id=$1 AND idempotency_key='rollback-f08'",[a])).rowCount).toBe(0);
  } finally {
    await owner.query("GRANT INSERT ON agentic_human_batch2_usage_ledger TO "+role);
  }
});

it("binds R22 checks to authenticated resources, fences writes on revocation and commits one signed outbox entry", async () => {
  let grant = true;
  let offline = false;
  const requests: string[] = [];
  const secret = randomUUID();
  const gateway = createServer(async (incoming, res) => {
    let raw = "";
    for await (const part of incoming) raw += part;
    const body = JSON.parse(raw);
    if (incoming.url !== "/v1/permissions/check" ||
      incoming.headers.authorization !== "Bearer " + secret ||
      body.subject.object.objectId !== user ||
      !body.consistency.fullyConsistent ||
      body.resource.objectType !== "r11_resource") {
      res.writeHead(401).end();
      return;
    }
    requests.push(body.permission);
    if (offline) { res.writeHead(503).end(); return; }
    const allowed = grant && body.resource.objectId === a + "/doc/protected";
    res.setHeader("content-type","application/json");
    res.end(JSON.stringify({permissionship: allowed ? "PERMISSIONSHIP_HAS_PERMISSION" : "PERMISSIONSHIP_NO_PERMISSION",checkedAt:{token: "revision-" + requests.length}}));
  });
  await new Promise<void>(resolve=>gateway.listen(0,"127.0.0.1",resolve));
  const address = gateway.address();
  if (!address || typeof address === "string") throw Error("No address");
  vi.stubEnv("R11_R22_ORIGIN", "http://127.0.0.1:" + address.port);
  vi.stubEnv("R11_R22_TOKEN", secret);
  vi.stubEnv("R11_R22_MODE", "r22");
  const obj = "doc:protected";
  const body = {schemaVersion:1,object:obj,relation:"edit"};
  const read = (workspace=a,stream=false) => new Request("https://app.example.test/api/v2/r11/rebac-isolation?object="+obj,{
    headers:{"x-api-key":token,"x-workspace-id":workspace,accept:stream?"text/event-stream":"application/json"}
  });
  const counts=async()=>(await owner.query(`SELECT
    (SELECT count(*)::int FROM agentic_human_reliability_incidents_f09 WHERE tenant_id=$1) AS records,
    (SELECT count(*)::int FROM agentic_human_batch2_usage_ledger WHERE tenant_id=$1 AND feature_id='R11-F09' AND operation='POST') AS units,
    (SELECT count(*)::int FROM agentic_human_cloudevents_outbox_f13 WHERE tenant_id=$1 AND idempotency_key LIKE 'R11-F09/%') AS events`,[a])).rows[0];
  try {
    const [first,second]=await Promise.all([rebac.POST(request("POST",body,a,"r22")),rebacAlias.POST(request("POST",body,a,"r22"))]);
    expect([first.status,second.status].sort()).toEqual([200,201]);
    const {record}=await first.json();
    expect((await second.json()).record.id).toBe(record.id);
    expect(record.payload.subject).toBe("user:"+user);
    expect(record.payload.outboxSignature).toHaveLength(64);
    expect(record.idempotencyKey).toBeUndefined();
    expect(await counts()).toEqual({records:1,units:1,events:1});
    expect((await rebac.GET(read(b))).status).toBe(403);
    expect((await rebac.POST(request("POST",{...body,object:"doc:other"},a,"r22"))).status).toBe(409);
    const patch={schemaVersion:1,id:record.id,expectedVersion:1};
    expect((await rebac.PATCH(request("PATCH",patch,b))).status).toBe(404);
    expect((await rebacAlias.PATCH(request("PATCH",patch))).status).toBe(200);
    expect((await rebac.PATCH(request("PATCH",patch))).status).toBe(409);
    expect(await (await rebac.GET(read(a,true))).text()).toContain(record.payload.object);
    offline=true;
    const cached=await rebacAlias.GET(read());
    expect((await cached.json()).degradedMode).toBe(true);
    const failed=await rebac.PATCH(request("PATCH",{...patch,expectedVersion:2}));
    expect(failed.status).toBe(503);
    expect((await failed.json()).error.code).toBe("OWN19_PROVIDER_UNAVAILABLE");
    offline=false;
    grant=false;
    expect((await rebacAlias.POST(request("POST",body,a,"r22"))).status).toBe(403);
    expect((await rebac.PATCH(request("PATCH",{...patch,expectedVersion:2}))).status).toBe(403);
    expect((await rebacAlias.GET(read())).status).toBe(403);
    expect((await rebacAlias.DELETE(request("DELETE",{...patch,expectedVersion:2}))).status).toBe(403);
    expect(await counts()).toEqual({records:1,units:1,events:2});
    grant=true;
    await owner.query("REVOKE INSERT ON agentic_human_batch2_usage_ledger FROM " + role);
    try{
      expect((await rebac.POST(request("POST",body,a,"db-error"))).status).toBe(503);
      expect(await counts()).toEqual({records:1,units:1,events:2});
    } finally {await owner.query("GRANT INSERT ON agentic_human_batch2_usage_ledger TO " + role)}
    expect((await rebacAlias.DELETE(request("DELETE",{...patch,expectedVersion:2}))).status).toBe(200);
    expect((await (await rebac.GET(read())).json()).records).toEqual([]);
    expect(await counts()).toEqual({records:1,units:1,events:3});
    expect(requests).toContain("delete");
  } finally { gateway.closeAllConnections();gateway.close(); }
},15000);
