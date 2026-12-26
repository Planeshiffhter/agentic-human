import { evaluate } from "@/lib/r11/batch9/patch-racing";
import { releaseReceipts } from "@/lib/r11/release-receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = releaseReceipts({
  featureId: "R11-F42",
  contract: "contracts.swarm.patch_race.v1",
  event: "com.kestrel.r11.speculative_parallel_patch_racing.v1",
  table: "agentic_human_speculative_patch_races_f42",
  ledger: "agentic_human_batch9_usage_ledger",
  evaluate,
});

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
