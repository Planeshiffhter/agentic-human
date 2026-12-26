import * as replay from "../app/api/v2/r11/execution-replay/route";
import * as replayAlias from "../app/api/v2/agentic_human/agent-execution-replay-audit-trail/route";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createBatch1RouteHandlers } from "../lib/r11/batch1/route-factory";
import { createBatch2RouteHandlers } from "../lib/r11/batch2/route-factory";
import { createBatch3RouteHandlers } from "../lib/r11/batch3/route-factory";
import { createBatch4RouteHandlers } from "../lib/r11/batch4/route-factory";
import { createBatch5RouteHandlers } from "../lib/r11/batch5/route-factory";
import { createBatch6RouteHandlers } from "../lib/r11/batch6/route-factory";
import { createBatch7RouteHandlers } from "../lib/r11/batch7/route-factory";
import { createBatch8RouteHandlers } from "../lib/r11/batch8/route-factory";
import { createBatch9RouteHandlers } from "../lib/r11/batch9/route-factory";
import { createBatch10RouteHandlers } from "../lib/r11/batch10/route-factory";
import { createBatch11RouteHandlers } from "../lib/r11/batch11/route-factory";
import { createBatch12RouteHandlers } from "../lib/r11/batch12/route-factory";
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

it("shares admission and failures across requests without blocking another workspace", async () => {
  const scope = "r11:{" + randomUUID() + ":test}";
  const results = await Promise.all(Array.from({ length: 61 }, () => admitRequest(scope)));
  expect(results.filter(status => status === 200)).toHaveLength(60);
  expect(results).toContain(429);
  await Promise.all(Array.from({ length: 5 }, () => recordFailure(scope)));
  expect(await admitRequest(scope)).toBe(503);
  expect(await admitRequest("r11:{" + randomUUID() + ":test}")).toBe(200);
});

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
