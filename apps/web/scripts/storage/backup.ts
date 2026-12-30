import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { z } from "zod";
import { canonicalChecksum } from "../../lib/r11/crypto";
import { PgBatch4Repository } from "../../lib/r11/batch4/repository";
import type { Generation, ObjectStore } from "./objects";
import {
  partition,
  provision,
  prune,
  readPage,
  snapshot,
  type Partition,
} from "./partition";

const identity = z.uuid();
const policy = z.object({
  source: z.literal("activity_log"),
  periodMonth: z.string(),
  retentionDays: z.number().int().min(7).max(3650),
  requestedBy: identity,
});
const manifest = z.strictObject({
  version: z.literal(1),
  count: z.number().int().nonnegative(),
  pages: z.number().int().nonnegative(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
});
type Manifest = z.infer<typeof manifest>;
const receipt = manifest.extend({
  generation: identity,
  expiresAt: z.iso.datetime(),
  verifiedAt: z.iso.datetime(),
});
const pageType = z.array(z.string()).min(1).max(64);
const sum = () => createHash("sha256");

async function exportPages(
  db: Client,
  p: Partition,
  job: string,
  files: Generation,
) {
  const digest = sum();
  let count = 0,
    pages = 0;
  for (;;) {
    const page = await db.query<{ doc: string; seq: string }>(readPage, [
      p.bucket,
      p.start,
      job,
      count,
    ]);
    if (!page.rows.length) break;
    const docs = page.rows.map((row) => {
      if (Number(row.seq) !== ++count) throw Error("Snapshot gap");
      digest.update(row.doc + "\n");
      return row.doc;
    });
    await files.write(String(pages++), docs);
  }
  const info = {
    version: 1 as const,
    count,
    pages,
    checksum: digest.digest("hex"),
  };
  await files.write("manifest", info);
  await files.seal();
  return info;
}

async function verify(
  files: Generation,
  expected: Manifest,
  receive?: (rows: string[]) => Promise<void>,
) {
  const info = manifest.parse(await files.read("manifest"));
  if (
    info.checksum !== expected.checksum ||
    info.count !== expected.count ||
    info.pages !== expected.pages ||
    info.pages !== Math.ceil(info.count / 64)
  )
    throw Error("Manifest mismatch");
  const digest = sum();
  let count = 0;
  for (let index = 0; index < info.pages; index++) {
    const rows = pageType.parse(await files.read(String(index)));
    for (const row of rows) {
      digest.update(row + "\n");
      count++;
    }
    await receive?.(rows);
  }
  if (digest.digest("hex") !== info.checksum || count !== info.count)
    throw Error("Content mismatch");
  return info;
}

async function setup(db: Client, tenant: string) {
  await db.query("BEGIN");
  await db.query(
    "SET LOCAL TIME ZONE 'UTC'; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'; SET LOCAL idle_in_transaction_session_timeout='60s'",
  );
  await db.query("SELECT set_config('r11.workspace_id',$1,true)", [tenant]);
  return new PgBatch4Repository({
    async query<T extends Record<string, unknown>>(
      text: string,
      values: readonly unknown[] = [],
    ) {
      const r = await db.query<T>(text, [...values]);
      return { rows: r.rows, rowCount: r.rowCount ?? 0 };
    },
  });
}

async function locked(db: Client, tenant: string, id: string) {
  identity.parse(tenant);
  identity.parse(id);
  const repo = await setup(db, tenant);
  const row = await repo.lockArchive(tenant, id);
  if (!row || row.tenantId !== tenant || row.id !== id)
    throw Error("Unknown snapshot");
  const { tenantId, idempotencyKey, status, payload, version } = row;
  if (
    row.auditChecksum !==
    canonicalChecksum({ tenantId, idempotencyKey, status, payload, version })
  )
    throw Error("Invalid catalog");
  const plan = policy.parse(payload);
  const p = partition(tenant, plan.periodMonth);
  if (p.leaf !== payload.physicalPartition) throw Error("Partition mismatch");
  return { repo, row, plan, p };
}

export async function maintain(
  db: Client,
  store: ObjectStore,
  tenant: string,
  id: string,
) {
  let pending: Generation | undefined;
  try {
    const { repo, row, plan, p } = await locked(db, tenant, id);
    const update = async (
      status: string,
      payloadPatch: Record<string, unknown>,
    ) => {
      const result = await repo.updateWithOptimisticLock("f17", {
        tenantId: tenant,
        id,
        expectedVersion: row.version,
        status,
        payloadPatch,
      });
      if (!result.ok) throw Error("Concurrent catalog update");
    };
    let status = row.status;
    if (status === "planned") {
      const valid = await db.query(
        "SELECT 1 FROM public.member WHERE workspace_id=$1 AND user_id=$2 AND role IN ('owner','admin') FOR SHARE",
        [tenant, plan.requestedBy],
      );
      if (!valid.rowCount) throw Error("Requesting administrator revoked");
      await provision(db, tenant, plan.periodMonth);
      const count = await snapshot(db, p, tenant, id);
      const generation = randomUUID();
      pending = store(tenant, id, plan.periodMonth, generation);
      const exported = await exportPages(db, p, id, pending);
      if (count !== exported.count) throw Error("Snapshot count mismatch");
      await verify(pending, exported);
      const now = Date.now();
      const proof = {
        ...exported,
        generation,
        verifiedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + plan.retentionDays * 86400000).toISOString(),
      };
      status = "backed_up";
      await update(status, { ...proof, receipt: proof });
    } else if (status === "backed_up") {
      const proof = receipt.parse(row.payload.receipt);
      if (Date.now() >= Date.parse(proof.expiresAt)) {
        await verify(
          store(tenant, id, plan.periodMonth, proof.generation),
          proof,
        );
        await prune(db, p, id, proof.count);
        status = "archived";
        await update(status, { prunedAt: new Date().toISOString() });
      }
    }
    // A lost COMMIT reply is ambiguous. Keep the immutable objects and let
    // the next run consult the catalog before attempting any more work.
    pending = undefined;
    await db.query("COMMIT");
    return status;
  } catch (e) {
    await db.query("ROLLBACK");
    await pending?.discard();
    throw e;
  }
}

// Restore only into a new recovery schema. No operational row is replaced.
// Compare PostgreSQL JSONB text end-to-end, including bigint and microseconds.
export async function restore(
  db: Client,
  clean: Client,
  store: ObjectStore,
  tenant: string,
  id: string,
) {
  let begun = false;
  if (db === clean) throw Error("Use a separate recovery connection");
  try {
    const { row, plan, p } = await locked(db, tenant, id);
    if (!["backed_up", "archived"].includes(row.status))
      throw Error("Backup unavailable");
    const proof = receipt.parse(row.payload.receipt);
    const files = store(tenant, id, plan.periodMonth, proof.generation);
    await clean.query("BEGIN");
    begun = true;
    await clean.query(
      "SET LOCAL TIME ZONE 'UTC'; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'",
    );
    const busy = await clean.query(
      "SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','m') LIMIT 1",
    );
    if (busy.rowCount) throw Error("Recovery database must be empty");
    await clean.query(`CREATE SCHEMA r11_recovery;
   REVOKE ALL ON SCHEMA r11_recovery FROM PUBLIC;
   CREATE TABLE r11_recovery.activity_log(id uuid PRIMARY KEY,workspace_id uuid NOT NULL,issue_id uuid,actor_type text,actor_id uuid,action text NOT NULL,details jsonb NOT NULL,created_at timestamptz NOT NULL)`);
    const validated = await verify(files, proof, async (rows) => {
      const inserted = await clean.query(
        `INSERT INTO r11_recovery.activity_log
      SELECT a.* FROM unnest($1::text[]) t(doc)
      CROSS JOIN LATERAL jsonb_populate_record(NULL::r11_recovery.activity_log,t.doc::jsonb) a
      WHERE a.workspace_id=$2 AND a.created_at >= $3::date AND a.created_at < $4::date`,
        [rows, tenant, p.start, p.end],
      );
      if (inserted.rowCount !== rows.length)
        throw Error("Recovery boundary mismatch");
    });
    const hash = sum();
    let count = 0;
    await clean.query(
      "DECLARE recovered CURSOR FOR SELECT to_jsonb(a)::text AS doc FROM r11_recovery.activity_log a ORDER BY created_at,id",
    );
    for (;;) {
      const page = await clean.query("FETCH 64 FROM recovered");
      if (!page.rows.length) break;
      for (const r of page.rows) {
        count++;
        hash.update(r.doc + "\n");
      }
    }
    if (count !== validated.count || hash.digest("hex") !== validated.checksum)
      throw Error("Recovery reconciliation failed");
    await clean.query("COMMIT");
    begun = false;
    await db.query("COMMIT");
    return validated;
  } catch (e) {
    if (begun) await clean.query("ROLLBACK");
    await db.query("ROLLBACK");
    throw e;
  }
}
