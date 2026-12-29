import { test } from "node:test";
import assert from "node:assert/strict";
import { drain } from "./dispatch-workflows.mjs";
const env = {
  R11_APP_ORIGIN: "https://app.example.test",
  R11_BRIDGE_TOKEN: "test",
  R11_BRIDGE_WORKSPACE: "alpha",
};
test("claims a due retry and requires a receiver receipt", async () => {
  const row = {
    id: "one",
    tenantId: "alpha",
    version: 2,
    status: "retrying",
    payload: { retryAttempt: 1 },
  };
  let calls = 0;
  const result = await drain(env, async (url, options) => {
    assert.equal(options.headers["x-workspace-id"], "alpha");
    assert.equal(options.redirect, "error");
    if (calls++ === 0) {
      assert.match(url, /pending=1$/);
      return globalThis.Response.json({ tenantId: "alpha", records: [row] });
    }
    const claim = calls === 2;
    assert.deepEqual(JSON.parse(options.body), {
      schemaVersion: 1,
      id: "one",
      expectedVersion: claim ? 2 : 3,
      action: claim ? "claim" : "deliver",
    });
    return globalThis.Response.json({
      tenantId: "alpha",
      record: {
        ...row,
        version: claim ? 3 : 4,
        status: claim ? "retrying" : "delivered",
        payload: claim ? {} : { receiptId: "receipt" },
      },
    });
  });
  assert.equal(calls, 3);
  assert.equal(result, 1);
});
test("rejects a mixed batch and an unavailable service", async () => {
  await assert.rejects(
    drain(env, async () =>
      globalThis.Response.json({
        tenantId: "alpha",
        records: [{ tenantId: "beta" }],
      }),
    ),
    /scope/,
  );
  await assert.rejects(
    drain(env, async () => new globalThis.Response(null, { status: 503 })),
    /503/,
  );
  await assert.rejects(
    drain({ ...env, R11_APP_ORIGIN: "http://insecure.test" }),
    /configuration/,
  );
});
