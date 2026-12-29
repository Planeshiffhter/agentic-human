import { test } from "node:test";
import assert from "node:assert/strict";
import { drain } from "./export-telemetry.mjs";
const env = {
  R11_APP_ORIGIN: "https://app.example.test",
  R11_EXPORT_TOKEN: "test",
  R11_EXPORT_WORKSPACE: "alpha",
};
test("resumes pending spans without exporting an acknowledged measurement again", async () => {
  const row = {
    id: "one",
    tenantId: "alpha",
    version: 2,
    payload: { sampled: true, metricsSent: true, traceSent: false },
  };
  let calls = 0;
  const result = await drain(env, async (url, options) => {
    assert.equal(options.headers["x-workspace-id"], "alpha");
    assert.equal(options.redirect, "error");
    if (calls++ === 0) {
      assert.match(url, /pending=1$/);
      return globalThis.Response.json({ tenantId: "alpha", records: [row] });
    }
    assert.deepEqual(JSON.parse(options.body), {
      schemaVersion: 1,
      id: "one",
      expectedVersion: 2,
      sink: "traces",
    });
    return globalThis.Response.json({
      tenantId: "alpha",
      record: {
        ...row,
        version: 3,
        payload: { traceSent: true, exported: true },
      },
    });
  });
  assert.equal(calls, 2);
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
