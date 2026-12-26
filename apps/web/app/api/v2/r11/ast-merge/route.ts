import { evaluate } from "@/lib/r11/batch12/ast-merge";
import { releaseReceipts } from "@/lib/r11/release-receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = releaseReceipts({
  featureId: "R11-F58",
  contract: "contracts.git.ast_merge.v1",
  event: "com.kestrel.r11.ast_aware_semantic_conflict_resolver.v1",
  table: "agentic_human_ast_conflict_resolvers_f58",
  ledger: "agentic_human_batch12_usage_ledger",
  evaluate,
});

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
