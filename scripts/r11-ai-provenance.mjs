import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { blob, git, hash, pin } from "./r11-trial.mjs";

// Require a reviewed declaration alongside the committed source.
export function prepare(repo, revision, path) {
  const source = blob(repo, revision, path);
  const manifest = JSON.parse(git(repo, "cat-file", "blob", pin(revision) + ":ci/provenance.json"));
  if (manifest.path !== path) throw Error("Manifest subject mismatch");
  return { schemaVersion: 1, revision, artifact: { revision, path,
    bytes: Buffer.from(source).toString("base64"), sha256: hash(source) },
    components: manifest.components, attribution: manifest.attribution };
}

export function validate(receipt, trustedKey, expected, workspace) {
  const key = createPublicKey(trustedKey);
  const raw = Buffer.from(receipt.statementBase64, "base64");
  if (key.asymmetricKeyType !== "ed25519" || !verify(null, raw, key, Buffer.from(receipt.signature, "base64"))) {
    throw Error("Invalid signature");
  }
  const statement = JSON.parse(raw);
  const predicate = statement.predicate;
  if (statement._type !== "https://in-toto.io/Statement/v1" ||
      statement.predicateType !== "urn:multica:r11:source-attribution:v1" ||
      statement.subject.length !== 1 || statement.subject[0].name !== expected.artifact.path ||
      statement.subject[0].digest.sha256 !== hash(Buffer.from(expected.artifact.bytes, "base64")) ||
      predicate.workspace !== workspace || predicate.revision !== expected.revision ||
      predicate.sbom.metadata.component.version !== expected.revision ||
      JSON.stringify(predicate.sbom.components) !== JSON.stringify(expected.components.map(c => ({ type: "library", name: c.name, version: c.version }))) ||
      JSON.stringify(predicate.attribution) !== JSON.stringify(expected.attribution.map(s => ({ start: s.start, end: s.end, author: s.author, model: s.model })))) {
    throw Error("Statement does not match the pinned inputs");
  }
  return "AI-Provenance-Receipt: sha256:" + hash(raw);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, revision, path, file, publicKey, workspace] = process.argv.slice(2);
  const source = prepare(".", revision, path);
  if (mode === "prepare") console.log(JSON.stringify(source));
  else if (mode === "verify" && workspace) {
    const receipt = JSON.parse(readFileSync(file, "utf8"));
    console.log(validate((receipt.record ?? receipt).payload, readFileSync(publicKey), source, workspace));
  } else throw Error("Expected prepare or verify with a trusted public key and workspace");
}
