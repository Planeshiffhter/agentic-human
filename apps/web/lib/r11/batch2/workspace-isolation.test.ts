import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { canonicalChecksum } from "../crypto";
import {
  isolationExport,
  isolationCreate,
  verifyIsolation,
} from "./workspace-isolation";

const tenant = randomUUID(),
  secret = randomUUID();
function sample(capabilities = ["tenant:export"], abiVersion = "v2") {
  const state = {
    tenantId: tenant,
    idempotencyKey: "seed",
    version: 1,
    status: "isolated",
    payload: { isolateName: "demo", capabilities, abiVersion },
  };
  return {
    ...state,
    auditChecksum: canonicalChecksum(state),
    id: randomUUID(),
    createdAt: "",
    updatedAt: "",
  };
}
it("enforces the capability mask on a fresh instance for both ABI versions", () => {
  const start = performance.now();
  const first = sample();
  const cold = isolationExport(first, tenant, 1, secret);
  console.info("F08 first manifest ms", performance.now() - start);
  expect(cold.text).toBeTruthy();
  for (const abi of ["v1", "v2"]) {
    const row = sample(["tenant:export"], abi);
    const manifest = JSON.parse(isolationExport(row, tenant, 1, secret).text!);
    expect(manifest).toMatchObject({
      abiVersion: abi,
      tenantId: tenant,
      id: row.id,
    });
    expect(
      isolationExport(sample(["tenant:kv:read"], abi), tenant, 1, secret)
        .status,
    ).toBe(403);
    expect(isolationExport(row, randomUUID(), 1, secret).status).toBe(409);
    expect(isolationExport(row, tenant, 2, secret).status).toBe(409);
    expect(isolationExport(row, tenant, 1, randomUUID()).text).not.toBe(
      JSON.stringify(manifest),
    );
  }
});
it("refuses tampering and expired execution budgets, including after caching", () => {
  const row = sample();
  expect(isolationExport(row, tenant, 1, secret).text).toBeTruthy();
  expect(verifyIsolation({ ...row, status: "active" }, tenant)).toBe(false);
  const clock = vi
    .spyOn(performance, "now")
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(1001);
  try {
    expect(isolationExport(row, tenant, 1, secret).status).toBe(503);
  } finally {
    clock.mockRestore();
  }
});
it("accepts only documented capabilities, lifecycle limits and versioned fields", () => {
  const input = { isolateName: "run", capabilities: ["tenant:kv:read"] };
  for (const extra of [
    { schemaVersion: 2 },
    { tenantId: tenant },
    { memoryLimitMb: 4096 },
    { cpuQuotaMs: 4 },
    { capabilities: ["tenant:export", "tenant:export"] },
    { capabilities: ["host:env:read"] },
  ]) {
    expect(isolationCreate.safeParse({ ...input, ...extra }).success).toBe(
      false,
    );
  }
});
