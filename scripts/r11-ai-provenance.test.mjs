import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fixture, checks } from "./r11-trial-fixture.mjs";
import { prepare, validate } from "./r11-ai-provenance.mjs";

test("uses committed bytes and rejects a rebased source, substituted key or altered SBOM", t => {
  const { repo, path, commit, write } = fixture(t, "export const add = 0;", checks);
  mkdirSync(join(repo, "ci"));
  write("ci/provenance.json", JSON.stringify({ path, components: [{ name: "pkg", version: "1" }],
    attribution: [{ start: 1, end: 1, author: "human" }] }));
  const revision = commit("export const add = (a,b) => a+b;");
  const input = prepare(repo, revision, path);
  write(path, "unsaved");
  assert.deepEqual(prepare(repo, revision, path), input);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicPem = key => key.export({ type: "spki", format: "pem" });
  const raw = Buffer.from(JSON.stringify({
    _type: "https://in-toto.io/Statement/v1", predicateType: "urn:multica:r11:source-attribution:v1",
    subject: [{ name: path, digest: { sha256: input.artifact.sha256 } }],
    predicate: { revision, workspace: "w", attribution: input.attribution,
      sbom: { metadata: { component: { version: revision } }, components: [{ type: "library", ...input.components[0] }] } },
  }));
  const receipt = { statementBase64: raw.toString("base64"), signature: sign(null, raw, privateKey).toString("base64") };
  const check = (i, key = publicKey) => validate(receipt, publicPem(key), i, "w");
  assert.match(check(input), /^AI-Provenance-Receipt: sha256:/);
  assert.throws(() => check({ ...input, revision: "c".repeat(40) }));
  assert.throws(() => check({ ...input, components: [] }));
  assert.throws(() => check(input, generateKeyPairSync("ed25519").publicKey));
});