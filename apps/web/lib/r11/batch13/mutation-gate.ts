import { z } from "zod";
import { revision } from "../release-artifact";
import type { Decision } from "../release-receipts";
import { modulePath, result, validRun } from "../trial";

const replacements = new Map([["+", "-"], ["-", "+"], ["*", "/"], ["<", "<="], ["<=", "<"],
  [">", ">="], [">=", ">"], ["===", "!=="], ["!==", "==="], ["&&", "||"], ["||", "&&"]]);
const report = z.object({
  schemaVersion: z.literal(1), revision, head: revision, base: revision, path: modulePath, baseline: result,
  mutants: z.array(result.extend({ line: z.number().int().positive(), column: z.number().int().positive(),
    from: z.string().max(3), to: z.string().max(3) }).strict()).min(1).max(24),
}).strict();

export function evaluate(raw: unknown): Decision {
  const parsed = report.safeParse(raw);
  if (!parsed.success) return { code: 400, error: "INVALID_MUTATION_REPORT" };
  const { revision, base, head, baseline, mutants } = parsed.data;
  if (head !== revision || head === base) return { code: 409, error: "STALE_DIFF" };
  if (baseline.outcome !== "pass" || !validRun(baseline) ||
      new Set(mutants.map(m => [m.line,m.column].join(":"))).size !== mutants.length ||
      new Set([baseline.sourceDigest, ...mutants.map(m => m.sourceDigest)]).size !== mutants.length + 1 ||
      mutants.some(m => !validRun(m) || m.testDigest !== baseline.testDigest || replacements.get(m.from) !== m.to)) {
    return { code: 400, error: "INCOMPARABLE_MUTATIONS" };
  }
  const completed = mutants.every(m => m.tests === baseline.tests && (m.outcome === "pass" || m.outcome === "fail"));
  const killed = mutants.filter(m => m.outcome === "fail" && m.tests === baseline.tests).length;
  const survivors = mutants.filter(m => m.outcome === "pass");
  const score = completed ? killed / mutants.length : null;
  const gatePassed = score !== null && score > 0.8 && survivors.length === 0;
  return { status: !completed ? "inconclusive" : gatePassed ? "passed" : "failed",
    payload: { ...parsed.data, score, killed, gatePassed, survivors } };
}
