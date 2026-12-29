// @vitest-environment node
import { it, expect } from "vitest";
import { newRecoveryKey, seal, unseal, rotate } from "./vault-client";
it("rotates a local key without giving revoked clients the new object", async () => {
  const id = crypto.randomUUID(),
    old = newRecoveryKey(),
    next = newRecoveryKey();
  const first = await seal("team", id, 1, old, "hidden 🗝");
  const second = await rotate("team", first, old, next);
  expect(second.epoch).toBe(2);
  expect(second.iv).not.toBe(first.iv);
  expect(await unseal("team", second, next)).toBe("hidden 🗝");
  expect(JSON.stringify(second)).not.toContain(next);
  expect(JSON.stringify(second)).not.toContain("hidden");
  await expect(unseal("team", second, old)).rejects.toThrow();
  await expect(
    unseal("team", { ...second, keyId: first.keyId }, old),
  ).rejects.toThrow();
  await expect(unseal("other", second, next)).rejects.toThrow();
  await expect(unseal("team", { ...second, epoch: 1 }, next)).rejects.toThrow();
  await expect(
    unseal("team", { ...second, objectId: crypto.randomUUID() }, next),
  ).rejects.toThrow();
  await expect(rotate("team", first, old, old)).rejects.toThrow();
  await expect(seal("team", id, 1, "bad", "a")).rejects.toThrow();
  await expect(seal("team", id, 1, next, "")).rejects.toThrow();
  await expect(seal("team", id, 1, next, "💭".repeat(2100))).rejects.toThrow();
});
