import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { provision, readPage } from "./partition";

async function benchmark() {
  const url = process.env.R11_BENCHMARK_DATABASE_URL;
  if (
    !url ||
    !/^postgres:\/\/postgres@127\.0\.0\.1:\d+\/r11_f17_benchmark$/.test(url)
  )
    throw Error("Use a fresh local benchmark database");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    if (
      (await client.query("SELECT to_regnamespace('r11_storage') AS occupied"))
        .rows[0].occupied
    )
      throw Error("Expected a clean database");
    const groups = [];
    for (let i = 0; i < 10; i++) {
      const tenant = randomUUID();
      const p = await provision(
        client,
        tenant,
        "2026-" + String(i + 1).padStart(2, "0"),
      );
      const id = randomUUID();
      groups.push({ p, id });
      // Compact synthetic documents isolate the partition and primary lookup costs.
      await client.query(
        `INSERT INTO r11_storage.archive(bucket,period,snapshot,seq,document)
 SELECT $1,$2,$3,n,'{}' FROM generate_series(1,5000000) n`,
        [p.bucket, p.start, id],
      );
      await client.query(`ANALYZE r11_storage.${p.leaf}`);
      console.log("Loaded", (i + 1) * 5000000);
    }
    const rows = Number(
      (await client.query("SELECT count(*) FROM r11_storage.archive")).rows[0]
        .count,
    );
    if (rows !== 50_000_000) throw Error("Incorrect size");
    const latencies: number[] = [];
    for (let i = 0; i < 250; i++) {
      const { p, id } = groups[i % groups.length]!;
      const args = [p.bucket, p.start, id, (i * 104729) % 4999936];
      if (i < groups.length) {
        const plan = (await client.query("EXPLAIN " + readPage, args)).rows
          .map((r) => r["QUERY PLAN"])
          .join(" ");
        if (
          !plan.includes("Index Scan") ||
          !plan.includes(p.leaf + "_page") ||
          plan.includes("Append")
        )
          throw Error(plan);
      }
      const start = performance.now();
      const result = await client.query(readPage, args);
      latencies.push(performance.now() - start);
      if (result.rowCount !== 64) throw Error("Incorrect page size");
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1]!;
    console.log(JSON.stringify({ rows, pages: latencies.length, p95 }));
    if (p95 >= 90) throw Error("Indexed read latency exceeded target");
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}
benchmark().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
