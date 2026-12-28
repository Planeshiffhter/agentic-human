import { evaluate } from "@/lib/r11/batch14/ai-provenance";
import { releaseReceipts } from "@/lib/r11/release-receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = releaseReceipts({
  featureId: "R11-F69",
  contract: "contracts.security.ai_provenance.v1",
  event: "com.kestrel.r11.cryptographic_provenance_ai_code_sbom_attestation.v1",
  table: "agentic_human_ai_provenances_f69",
  ledger: "agentic_human_batch14_usage_ledger",
  evaluate,
});
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
