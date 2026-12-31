import { expect, it } from "vitest";
import { murmur32, evaluateRollout } from "./rollout";
import { F25CreateSchema } from "./domain";

it("uses the x86_32 values for empty, partial and full blocks", () => {
  expect(murmur32("")).toBe(0);
  expect(murmur32("foo")).toBe(0xf6a5c420);
  expect(murmur32("hello")).toBe(0x248bfa47);
  expect(murmur32("The quick brown fox jumps over the lazy dog")).toBe(
    0x2e4ff723,
  );
});
it("holds cohorts across two replicas, rollback and reconnect", () => {
  const rule = {
    tenantId: "demo",
    flagKey: "release",
    rolloutPercent: 50,
    variants: ["control", "treatment"],
    disabled: false,
  };
  const enabled = new Set<number>();
  for (let i = 0; i < 500; i++) {
    const a = { ...rule, subjectKey: "user-" + i };
    const b = structuredClone(a);
    const first = evaluateRollout(a);
    if (first.enabled) enabled.add(i);
    expect(evaluateRollout({ ...b, disabled: true })).toEqual({
      bucket: first.bucket,
      enabled: false,
      assignedVariant: "control",
    });
    expect(evaluateRollout({ ...a, rolloutPercent: 0 }).enabled).toBe(false);
    expect(evaluateRollout({ ...b, rolloutPercent: 100 }).bucket).toBe(
      first.bucket,
    );
    expect(evaluateRollout(b)).toEqual(first);
  }
  expect(enabled.size).toBeGreaterThan(180);
  expect(enabled.size).toBeLessThan(320);
});
it("rejects unsupported rules and ambiguous variants", () => {
  const input = { flagKey: "experiment", subjectKey: "subject" };
  expect(
    F25CreateSchema.safeParse({ ...input, algorithm: "new" }).success,
  ).toBe(false);
  expect(
    F25CreateSchema.safeParse({ ...input, variants: ["same", "same"] }).success,
  ).toBe(false);
  expect(F25CreateSchema.parse(input).algorithm).toBe("sha256");
});
