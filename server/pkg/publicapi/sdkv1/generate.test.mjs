import { test } from "node:test";
import assert from "node:assert/strict";
import { current, generate, verify } from "./generate.mjs";
test("the frozen clients and gRPC routes are regenerated from the shared OpenAPI operations", () => {
  const artifacts = generate(current());
  verify(artifacts);
  const schema = JSON.parse([...artifacts.values()][0]);
  assert.equal(schema.info.version, "1.0.0");
  assert.deepEqual(Object.keys(schema.paths), [
    "/issues/{issue_ref}",
    "/issues/{issue_ref}/comments",
    "/tasks/{task_id}/messages",
  ]);
});
test("a removed field or changed method breaks the v1.0 freeze", () => {
  const doc = current();
  delete doc.components.schemas.Issue.properties.title;
  assert.throws(() => verify(generate(doc)), /drift/);
  const changed = current();
  changed.components.schemas.Issue.properties.title.type = "integer";
  assert.throws(() => generate(changed), /drift/);
  const op = current();
  delete op.paths["/issues/{issue_ref}"].get;
  assert.throws(() => generate(op), /surface/);
});
