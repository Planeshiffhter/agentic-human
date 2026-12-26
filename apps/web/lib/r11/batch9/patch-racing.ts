import { z } from "zod";
import { revision } from "../release-artifact";
import type { Decision } from "../release-receipts";
import { modulePath, result, validRun } from "../trial";

const race = z.object({
  schemaVersion: z.literal(1), priority: z.literal("P0"), revision, base: revision, path: modulePath,
  baseline: result,
  candidates: z.array(result.extend({ commit: revision, diffLines: z.number().int().min(1).max(250) }).strict()).length(3),
}).strict();

export function evaluate(raw: unknown): Decision {
  const parsed = race.safeParse(raw);
  if (!parsed.success) return { code: 400, error: "INVALID_RACE" };
  const { revision, base, baseline, candidates, path } = parsed.data;
  if (revision !== base) return { code: 409, error: "STALE_BASE" };
  if (!validRun(baseline) || baseline.outcome !== "fail" ||
      new Set([base, ...candidates.map(c => c.commit)]).size !== 4 ||
      candidates.some(c => !validRun(c) || c.testDigest !== baseline.testDigest ||
        c.sourceDigest === baseline.sourceDigest ||
        ((c.outcome === "pass" || c.outcome === "fail") && c.tests !== baseline.tests))) {
    return { code: 400, error: "NONCOMPARABLE_RUNS" };
  }
  candidates.sort((a,b) => a.diffLines - b.diffLines || (a.commit < b.commit ? -1 : 1));
  const incomplete = candidates.some(c => c.outcome === "timeout" || c.outcome === "invalid");
  const winner = incomplete ? null : candidates.find(c => c.outcome === "pass")?.commit ?? null;
  return { status: incomplete ? "inconclusive" : winner ? "selected" : "failed",
    payload: { revision, path, priority: "P0", baseline, candidates, winner } };
}
