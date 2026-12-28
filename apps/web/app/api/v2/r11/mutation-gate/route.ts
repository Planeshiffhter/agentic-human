import { evaluate } from "@/lib/r11/batch13/mutation-gate";
import { releaseReceipts } from "@/lib/r11/release-receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = releaseReceipts({
  featureId: "R11-F64",
  contract: "contracts.ci.mutation_gate.v1",
  event: "com.kestrel.r11.mutation_testing_edge_case_synthesis_gate.v1",
  table: "agentic_human_mutation_gates_f64",
  ledger: "agentic_human_batch13_usage_ledger",
  evaluate,
});
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
