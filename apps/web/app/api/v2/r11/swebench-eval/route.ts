import { evaluate } from "@/lib/r11/batch14/swebench-eval";
import { releaseReceipts } from "@/lib/r11/release-receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = releaseReceipts({
  featureId: "R11-F67",
  contract: "contracts.eval.swebench_harness.v1",
  event: "com.kestrel.r11.continuous_repo_specific_swe_bench_eval_harness.v1",
  table: "agentic_human_swebench_evals_f67",
  ledger: "agentic_human_batch14_usage_ledger",
  evaluate,
});

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
