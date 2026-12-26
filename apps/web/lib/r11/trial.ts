import { z } from "zod";
import { digest } from "./release-artifact";

export const modulePath = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]{0,180}\.mjs$/)
  .refine(x => !x.includes("/.") && !x.includes("//"));
export const result = z.object({
  sourceDigest: digest, testDigest: digest,
  outcome: z.enum(["pass", "fail", "timeout", "invalid"]),
  tests: z.number().int().min(0).max(10000), passed: z.number().int().min(0).max(10000),
}).strict();
type Result = z.infer<typeof result>;
export function validRun(run: Result) {
  if (run.passed > run.tests) return false;
  if (run.outcome === "pass") return run.passed === run.tests && run.tests > 0;
  if (run.outcome === "fail") return run.passed < run.tests;
  return true;
}
