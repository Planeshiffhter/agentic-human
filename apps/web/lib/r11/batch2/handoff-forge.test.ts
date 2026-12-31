import { expect, it } from "vitest";
import { handoff, seal, verifyRecipient } from "./handoff-forge";
import { randomUUID } from "node:crypto";
const draft = {
  schemaVersion: 1,
  forge: "github",
  sourceRepo: "team/source",
  targetRepo: "team/target",
  sourceSha: "a".repeat(40),
  targetBase: "b".repeat(40),
  summary: "ready",
};
it("binds content, workspace, destination, base and actor to the delivery", () => {
  const key = randomUUID();
  const body = {
    workspace: randomUUID(),
    actor: "admin",
    deliveryId: "0".repeat(64),
    input: handoff.parse(draft),
  };
  const receipt = seal(body, key);
  expect(verifyRecipient(receipt, body, key)).toBe(true);
  expect(verifyRecipient(receipt, body, randomUUID())).toBe(false);
  for (const delta of [
    { actor: "a" },
    { workspace: randomUUID() },
    { input: { ...body.input, targetRepo: "team/other" } },
    { input: { ...body.input, targetBase: "c".repeat(40) } },
  ]) {
    expect(verifyRecipient(receipt, { ...body, ...delta }, key)).toBe(false);
  }
  expect(
    verifyRecipient({ ...receipt, signature: "0".repeat(64) }, body, key),
  ).toBe(false);
});
it("refuses arbitrary endpoints, moving refs and invalid repositories", () => {
  for (const invalid of [
    { targetRepo: "team/../other" },
    { forge: "file" },
    { targetRepo: "TEAM/SOURCE" },
    { sourceSha: "main" },
    { extra: true },
    { summary: " " },
    { targetBase: "0".repeat(40) },
  ]) {
    expect(handoff.safeParse({ ...draft, ...invalid }).success).toBe(false);
  }
});
