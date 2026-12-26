import { expect, it } from "vitest";
import { F66CreateSchema, evaluateFormalVerification as solve } from "./finite-domain";

const contract = F66CreateSchema.parse({
  schemaVersion: 1, repoSlug: "org/ledger", prNumber: 10, revision: "c".repeat(40),
  variables: [{ name: "balance", min: 0, max: 4 }, { name: "debit", min: 0, max: 4 }],
  assumptions: [{ name: "funds", left: ["debit"], relation: "<=", right: ["balance"] }],
  invariants: [{ name: "nonnegative", left: ["balance", "debit", "-"], relation: ">=", right: [0] }],
});

it("exhausts the finite product and binds the proof to exact inputs, revision and tenant", async () => {
  const result = await solve(contract, "one");
  expect(result).toMatchObject({ verdict: "proved", cases: 25, qualifying: 15, checks: 15 });
  expect(result.proofArtifactSha256).toMatch(/^[0-9a-f]{64}$/);
  expect((await solve(contract, "one")).proofArtifactSha256).toBe(result.proofArtifactSha256);
  expect((await solve(contract, "two")).proofArtifactSha256).not.toBe(result.proofArtifactSha256);
  expect((await solve({ ...contract, revision: "a".repeat(40) }, "one")).proofArtifactSha256).not.toBe(result.proofArtifactSha256);
});

it("retains a deterministic first witness and evaluates large products exactly", async () => {
  const failed = await solve({ ...contract, assumptions: [] }, "one");
  expect(failed).toMatchObject({ verdict: "counterexample", proofArtifactSha256: null, cases: 6,
    counterexample: { invariant: "nonnegative", input: { balance: 0, debit: 1 }, left: "-1", right: "0" } });
  const large = await solve({ ...contract, invariants: [{ name: "exact",
    left: [1000000, 1000000, "*", 1000000, "*", 1, "+"], relation: ">", right: [1000000, 1000000, "*", 1000000, "*"] }] }, "one");
  expect(large.verdict).toBe("proved");
});

it("never reports proof when interrupted, timed out, exhausted or vacuous", async () => {
  let now = 0;
  const timed = await solve(contract, "one", undefined, () => now += 2000);
  expect(timed).toMatchObject({ verdict: "timeout", solverTimedOut: true, proofArtifactSha256: null, slaCompliant: false });
  expect((await solve({ ...contract, maxCases: 24 }, "one")).verdict).toBe("case_limit");
  expect((await solve({ ...contract, assumptions: [{ name: "never", left: [0], relation: ">", right: [1] }] }, "one")).verdict).toBe("empty_domain");
  await expect(solve(contract, "one", AbortSignal.abort())).rejects.toThrow();
});

it("rejects fabricated scores, malformed expressions and invalid bounds", () => {
  for (const change of [
    { invariantViolations: 0 }, { solverDurationMs: 0 }, { timeoutMs: 60001 }, { maxCases: 250001 },
    { variables: [{ name: "value", min: 10, max: 1 }] }, { variables: [...contract.variables, contract.variables[0]] },
    ...[["missing"], [1, "+"], [1, 2], ["process.exit()"]].map(left => ({ invariants: [{ ...contract.invariants[0], left }] })),
  ]) expect(F66CreateSchema.safeParse({ ...contract, ...change }).success).toBe(false);
});
