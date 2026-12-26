import { setImmediate as yieldTurn } from "node:timers/promises";
import { z } from "zod";
import { canonicalChecksum } from "../crypto";

const identifier = z.string().regex(/^[a-z][A-Za-z0-9_]{0,31}$/);
const integer = z.number().int().min(-1_000_000).max(1_000_000);
const variable = z.strictObject({ name: identifier, min: integer, max: integer });
const arithmetic = z.enum(["+", "-", "*", "min", "max"]);
const expression = z.array(z.union([integer, arithmetic, identifier])).min(1).max(31);
const rule = z.strictObject({
  name: identifier, left: expression, relation: z.enum(["=", "!=", "<", "<=", ">", ">="]), right: expression,
});

// A finite contract is data, never JavaScript. Validate every stack and reference
// before any assignment is enumerated, including unreachable hypotheses.
export const F66CreateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  repoSlug: z.string().max(160).regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/),
  prNumber: z.number().int().positive(),
  revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  variables: z.array(variable).min(1).max(6),
  assumptions: z.array(rule).max(8).default([]),
  invariants: z.array(rule).min(1).max(8),
  maxCases: z.number().int().positive().max(250000).default(100000),
  timeoutMs: z.number().int().positive().max(60000).default(2500),
}).refine(input => {
  const names = new Set(input.variables.map(v => v.name));
  const rules = [...input.assumptions, ...input.invariants];
  if (names.size !== input.variables.length || new Set(rules.map(r => r.name)).size !== rules.length ||
      input.variables.some(v => v.min > v.max || arithmetic.safeParse(v.name).success)) return false;
  return rules.every(r => [r.left, r.right].every(tokens => {
    let depth = 0;
    for (const t of tokens) {
      if (typeof t === "number" || names.has(t)) depth++;
      else if (!arithmetic.safeParse(t).success || --depth < 1) return false;
    }
    return depth === 1;
  }));
}, "Check variable ranges, unique names and postfix expressions.");

type Contract = z.infer<typeof F66CreateSchema>;
type Assignment = Record<string, number>;
type Rule = z.infer<typeof rule>;

function value(tokens: Rule["left"], assignment: Assignment) {
  const stack: bigint[] = [];
  for (const t of tokens) {
    if (typeof t === "number") stack.push(BigInt(t));
    else if (Object.hasOwn(assignment, t)) stack.push(BigInt(assignment[t]!));
    else {
      const b = stack.pop()!;
      const a = stack.pop()!;
      switch (t) {
        case "+": stack.push(a + b); break;
        case "-": stack.push(a - b); break;
        case "*": stack.push(a * b); break;
        case "min": stack.push(a < b ? a : b); break;
        case "max": stack.push(a > b ? a : b); break;
        default: throw new Error("Unrecognized operator");
      }
    }
  }
  return stack[0]!;
}

function failure(r: Rule, assignment: Assignment) {
  const a = value(r.left, assignment);
  const b = value(r.right, assignment);
  const holds = { "=": a === b, "!=": a !== b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b };
  return holds[r.relation] ? null : {
    invariant: r.name, left: a.toString(), relation: r.relation, right: b.toString(), input: { ...assignment },
  };
}

type Verdict = "proved" | "counterexample" | "timeout" | "case_limit" | "empty_domain";
export async function evaluateFormalVerification(
  contract: Contract, tenantId: string, signal?: AbortSignal, clock = () => performance.now()
) {
  // Leave headroom for accounting in the request's PostgreSQL transaction.
  const start = clock();
  const budget = Math.min(4000, contract.timeoutMs);
  const assignment: Assignment = Object.fromEntries(contract.variables.map(v => [v.name, v.min]));
  let cases = 0;
  let qualifying = 0;
  let checks = 0;
  function finish(verdict: Verdict, counterexample: ReturnType<typeof failure> = null) {
    const evidence = {
      solver: "bounded-integer-v1", tenantId, contract, cases, qualifying, checks, verdict, counterexample,
    };
    return {
      ...evidence, boundedBudgetMs: budget, solverTimedOut: verdict === "timeout",
      solverDurationMs: Math.max(0, Math.round(clock() - start)),
      proofArtifactSha256: verdict === "proved" ? canonicalChecksum(evidence) : null,
      slaCompliant: verdict === "proved",
    };
  }
  for (;;) {
    signal?.throwIfAborted();
    if (clock() - start >= budget) return finish("timeout");
    if (cases >= contract.maxCases) return finish("case_limit");
    cases++;
    if (contract.assumptions.every(r => failure(r, assignment) === null)) {
      qualifying++;
      for (const r of contract.invariants) {
        const counterexample = failure(r, assignment);
        checks++;
        if (counterexample) return finish("counterexample", counterexample);
      }
    }
    if (clock() - start >= budget) return finish("timeout");
    let carry = true;
    for (const v of contract.variables) {
      if (assignment[v.name]! < v.max) {
        assignment[v.name] = assignment[v.name]! + 1;
        carry = false;
        break;
      }
      assignment[v.name] = v.min;
    }
    if (carry) return finish(qualifying ? "proved" : "empty_domain");
    if (cases % 128 === 0) await yieldTurn();
  }
}
