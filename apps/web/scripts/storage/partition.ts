import { createHash } from "node:crypto";
import type { Client } from "pg";

export function partition(tenant: string, month: string) {
  if (!/^(?:19|20|21)\d\d-(?:0[1-9]|1[012])$/.test(month))
    throw Error("Invalid month");
  const bucket = createHash("sha256").update(tenant).digest()[0]! % 16;
  const parent = "activity_p" + String(bucket).padStart(3, "0");
  const leaf = parent + "_" + month.replace("-", "_");
  const next = new Date(month + "-01T00:00:00Z");
  next.setUTCMonth(next.getUTCMonth() + 1);
  return {
    bucket,
    parent,
    leaf,
    start: month + "-01",
    end: next.toISOString().slice(0, 10),
  };
}
export type Partition = ReturnType<typeof partition>;

// The operator owns this private schema. The web application has no access to it.
// Only partition() constructs identifiers and date literals.
export async function provision(db: Client, tenant: string, month: string) {
  const p = partition(tenant, month);
  await db.query("SELECT pg_advisory_xact_lock(1117, 17)");
  await db.query(`
 CREATE SCHEMA IF NOT EXISTS r11_storage;
 REVOKE ALL ON SCHEMA r11_storage FROM PUBLIC;
 CREATE TABLE IF NOT EXISTS r11_storage.archive(
 bucket smallint NOT NULL, period date NOT NULL, snapshot uuid NOT NULL,
 seq bigint NOT NULL, document jsonb NOT NULL
 ) PARTITION BY LIST(bucket);
 CREATE TABLE IF NOT EXISTS r11_storage.${p.parent} PARTITION OF r11_storage.archive
 FOR VALUES IN (${p.bucket}) PARTITION BY RANGE(period);
 CREATE TABLE IF NOT EXISTS r11_storage.${p.leaf} PARTITION OF r11_storage.${p.parent}
 FOR VALUES FROM ('${p.start}') TO ('${p.end}');
 CREATE UNIQUE INDEX IF NOT EXISTS ${p.leaf}_page ON r11_storage.${p.leaf}(snapshot,seq);
 `);
  return p;
}
export const readPage = `SELECT seq,document::text AS doc FROM r11_storage.archive
 WHERE bucket=$1 AND period=$2 AND snapshot=$3 AND seq>$4 ORDER BY seq LIMIT 64`;

export async function snapshot(
  db: Client,
  p: Partition,
  tenant: string,
  job: string,
) {
  return (
    await db.query(
      `INSERT INTO r11_storage.archive(bucket,period,snapshot,seq,document)
 SELECT $1,$2::date,$3,row_number() over (ORDER BY created_at,id),to_jsonb(a)
 FROM public.activity_log a WHERE workspace_id=$4
 AND created_at >= $2::date AND created_at < $5::date`,
      [p.bucket, p.start, job, tenant, p.end],
    )
  ).rowCount;
}

export async function prune(
  db: Client,
  p: Partition,
  job: string,
  count: number,
) {
  await db.query("SELECT pg_advisory_xact_lock(1117,17)");
  const result = await db.query(
    `DELETE FROM r11_storage.archive WHERE bucket=$1
 AND period=$2 AND snapshot=$3`,
    [p.bucket, p.start, job],
  );
  if (result.rowCount !== count) throw Error("Incomplete snapshot");
  // A bucket may still contain neighboring tenants, including unexpired snapshots.
  const other = await db.query(`SELECT 1 FROM r11_storage.${p.leaf} LIMIT 1`);
  if (!other.rowCount) await db.query(`DROP TABLE r11_storage.${p.leaf}`);
}
