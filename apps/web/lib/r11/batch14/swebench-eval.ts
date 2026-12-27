import { z } from "zod";
import { digest, revision } from "../release-artifact";
import type { Decision } from "../release-receipts";
import { modulePath, result, validRun } from "../trial";

const name = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/);
const benchmark = z.object({
  schemaVersion: z.literal(1), revision, snapshot: revision, corpus: name,
  version: z.number().int().positive(), manifestDigest: digest, models: z.array(name).min(1).max(3),
  cutoff: z.number().int().positive(),
  examples: z.array(z.object({
    id: name, path: modulePath, base: revision, solution: revision, timestamp: z.number().int().positive(),
    before: result, reference: result, runs: z.array(result.extend({ model: name, commit: revision }).strict()).min(1).max(3),
  }).strict()).min(1).max(10),
}).strict();

export function evaluate(raw: unknown): Decision {
  const parsed = benchmark.safeParse(raw);
  if (!parsed.success) return { code: 400, error: "INVALID_CORPUS" };
  const { revision, snapshot, models, examples, cutoff } = parsed.data;
  if (snapshot !== revision) return { code: 409, error: "STALE_CORPUS" };
  const commits = examples.flatMap(e => [e.base, e.solution, ...e.runs.map(r => r.commit)]);
  if (new Set(commits).size !== commits.length || new Set(models).size !== models.length ||
    new Set(examples.map(e => e.id)).size !== examples.length || examples.some(e => e.timestamp <= cutoff)) {
    return { code: 400, error: "CONTAMINATED_CORPUS" };
  }
  for (const { runs, before, reference } of examples) {
    if (!validRun(before) || before.outcome !== "fail" || reference.outcome !== "pass" ||
        runs.length !== models.length || runs.some((r,i) => r.model !== models[i]) ||
        [reference, ...runs].some(r => !validRun(r) || r.testDigest !== before.testDigest ||
          (["pass","fail"].includes(r.outcome) && r.tests !== before.tests))) {
      return { code: 400, error: "INCOMPARABLE_RUNS" };
    }
  }
  const scores = models.map((model, i) => {
    const runs = examples.map(e => e.runs[i]!);
    const resolved = runs.filter(r => r.outcome === "pass").length;
    const incomplete = runs.filter(r => ["timeout","invalid"].includes(r.outcome)).length;
    return { model, resolved, incomplete, total: runs.length, score: incomplete ? null : resolved / runs.length };
  });
  return { status: scores.some(s => s.incomplete) ? "inconclusive" : "scored", payload: { ...parsed.data, scores } };
}
