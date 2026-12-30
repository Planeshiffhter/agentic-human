// Run one supervised instance for each configured workspace and receiver.
import { Pool } from "pg";
import { PairDelivery } from "../lib/r11/batch2/pair-delivery";
import { getValidatedSigningSecret } from "../lib/r11/crypto";
import { getValidatedDatabaseUrl } from "../lib/r11/db";

const pool = new Pool({
  connectionString: getValidatedDatabaseUrl(),
  max: 2,
  connectionTimeoutMillis: 1500,
  statement_timeout: 5000,
});
const worker = new PairDelivery(pool, {
  workspace: process.env.R11_PAIR_WORKSPACE ?? "",
  endpoint: process.env.R11_PAIR_WEBHOOK_URL ?? "",
  webhookKey: process.env.R11_PAIR_WEBHOOK_SECRET ?? "",
  signingKey: getValidatedSigningSecret(),
});
let stopped = false;
let timer: NodeJS.Timeout | undefined;
function stop() {
  stopped = true;
  if (timer) {
    clearTimeout(timer);
    void pool.end();
  }
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);

async function dispatch() {
  timer = undefined;
  let delay = 1000;
  try {
    const result = await worker.dispatch();
    delay = result.blocked ? 1000 : result.claimed === 32 ? 0 : 75;
    if (result.claimed) console.info("Pair delivery", result);
  } catch {
    console.error(
      "Pair queue unavailable. Unacknowledged leases will be reclaimed.",
    );
  }
  if (stopped) await pool.end();
  else timer = setTimeout(dispatch, delay);
}
void dispatch();
