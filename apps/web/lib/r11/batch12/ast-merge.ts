import { z } from "zod";
import { digest, revision } from "../release-artifact";
import type { Decision } from "../release-receipts";
import { modulePath, result, validRun } from "../trial";

const proposal = z.object({
  schemaVersion: z.literal(1), revision, left: revision, right: revision, base: revision,
  path: modulePath, inputs: z.array(digest).length(3), testDigest: digest,
  conflicts: z.array(z.string().regex(/^(?:#structure|#tail|[a-zA-Z_$][a-zA-Z_$0-9]{0,99})$/)).max(201),
  run: result.nullable(),
}).strict();

export function evaluate(raw: unknown): Decision {
  const parsed = proposal.safeParse(raw);
  if (!parsed.success) return { code: 400, error: "INVALID_MERGE" };
  const { revision, left, right, base, conflicts, run, testDigest } = parsed.data;
  if (revision !== left) return { code: 409, error: "STALE_BRANCH" };
  if (new Set([base, left, right]).size !== 3 || Boolean(conflicts.length) !== (run === null) ||
      (run && (run.testDigest !== testDigest || !validRun(run)))) {
    return { code: 400, error: "MISSING_OR_CONFLICTING_TESTS" };
  }
  const accepted = run?.outcome === "pass";
  return { status: conflicts.length ? "review" : accepted ? "tested" : run?.outcome === "fail" ? "failed" : "inconclusive",
    payload: { ...parsed.data, acceptedDigest: accepted ? run.sourceDigest : null } };
}
