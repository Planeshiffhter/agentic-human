import { Client } from "pg";
import { z } from "zod";
import { privateObjects } from "./objects";
import { maintain, restore } from "./backup";

async function run() {
  const [mode, workspace, snapshot] = process.argv.slice(2);
  const tenant = z.uuid().parse(workspace);
  if (mode !== "maintain" && mode !== "restore") throw Error("Unknown command");
  const {
    R11_ARCHIVE_DATABASE_URL: source,
    R11_RESTORE_DATABASE_URL: target,
    R11_BACKUP_ROOT: root,
    R11_BACKUP_KEY: key,
  } = process.env;
  if (!source || !key || !root)
    throw Error("Incomplete operator configuration");
  const store = await privateObjects(root, key);
  const db = new Client({
    connectionString: source,
    connectionTimeoutMillis: 5000,
  });
  await db.connect();
  try {
    if (mode === "restore") {
      const job = z.uuid().parse(snapshot);
      if (!target || target === source)
        throw Error("Separate recovery database required");
      const clean = new Client({
        connectionString: target,
        connectionTimeoutMillis: 5000,
      });
      await clean.connect();
      try {
        console.log(await restore(db, clean, store, tenant, job));
      } finally {
        await clean.end();
      }
      return;
    }
    if (snapshot) {
      console.log(await maintain(db, store, tenant, z.uuid().parse(snapshot)));
      return;
    }
    await db.query("BEGIN");
    await db.query("SELECT set_config('r11.workspace_id',$1,true)", [tenant]);
    const jobs = await db.query<{ id: string }>(
      `SELECT id FROM agentic_human_storage_partition_catalog_f17
   WHERE tenant_id=$1 AND payload_json->>'source'='activity_log'
   AND (status='planned' OR (status='backed_up' AND (payload_json->>'expiresAt')::timestamptz<=now()))
   ORDER BY updated_at,id`,
      [tenant],
    );
    await db.query("COMMIT");
    for (const { id } of jobs.rows) {
      try {
        console.log(id, await maintain(db, store, tenant, id));
      } catch {
        console.error(
          id,
          "Snapshot maintenance failed. Correct the cause and retry.",
        );
        process.exitCode = 1;
      }
    }
  } finally {
    await db.end();
  }
}
run().catch(() => {
  console.error(
    "Storage operation failed. Check permissions, configuration and snapshot integrity.",
  );
  process.exitCode = 1;
});
