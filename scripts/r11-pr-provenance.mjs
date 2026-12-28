import { createPublicKey, verify } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { git, hash, pin } from "./r11-trial.mjs";

const manifestPath = "ci/provenance.json";
const regular = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})$/;
function read(repo, revision, path) {
  const record = git(repo, "--literal-pathspecs", "ls-tree", "-z", revision, "--", path);
  if (!record) return null;
  const [header, found] = record.split("\t");
  const entry = regular.exec(header);
  if (!entry || found !== path + "\0") throw Error("Unsupported Git entry " + path);
  const body = git(repo, "cat-file", "blob", entry[2]);
  if (body.includes("\0") || body.includes("\uFFFD")) throw Error("Expected UTF-8 text " + path);
  return { mode: entry[1], body };
}

// Never read a PR-supplied path from the filesystem, execute a hook, or
// inspect a checked-out symlink. The Git diff defines the complete inventory.
export function preparePullRequest(repo, base, revision) {
  for (const sha of [base, revision]) {
    if (git(repo, "cat-file", "-t", pin(sha)).trim() !== "commit") throw Error("Expected a commit");
  }
  const mergeBase = git(repo, "merge-base", base, revision).trim();
  const tree = git(repo, "rev-parse", revision + "^{tree}").trim();
  const paths = git(
    repo,
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--name-only",
    "-z",
    pin(mergeBase),
    revision,
    "--",
  )
    .split("\0")
    .filter((p) => p && p !== manifestPath);
  if (!paths.length || paths.length > 256) throw Error("Expected 1 to 256 changed paths");
  const manifest = read(repo, revision, manifestPath);
  if (!manifest) throw Error("Missing committed provenance manifest");
  const { schemaVersion, components, files: declarations } = JSON.parse(manifest.body);
  if (schemaVersion !== 2 || !Array.isArray(declarations) || !Array.isArray(components))
    throw Error("Invalid PR manifest");
  const declared = new Map(declarations.map((f) => [f.path, f.attribution]));
  if (declared.size !== declarations.length) throw Error("Duplicate declaration");
  const files = [],
    removed = [];
  for (const path of paths) {
    const source = read(repo, revision, path);
    if (!source) {
      removed.push(path);
      continue;
    }
    const attribution = declared.get(path);
    if (!Array.isArray(attribution)) throw Error("Missing attribution for " + path);
    declared.delete(path);
    files.push({
      path,
      mode: source.mode,
      sha256: hash(source.body),
      lines: source.body ? source.body.replace(/\n$/, "").split("\n").length : 0,
      attribution,
    });
  }
  if (declared.size) throw Error("Unexpected file declaration");
  return {
    schemaVersion,
    base,
    revision,
    tree,
    mergeBase,
    manifestSha256: hash(manifest.body),
    files,
    removed,
    components,
  };
}

export function verifyPullRequest(receipt, trustedKey, expected, workspace) {
  const key = createPublicKey(trustedKey);
  const raw = Buffer.from(receipt.statementBase64, "base64");
  if (
    !workspace ||
    key.asymmetricKeyType !== "ed25519" ||
    !verify(null, raw, key, Buffer.from(receipt.signature, "base64"))
  ) {
    throw Error("Invalid signature or workspace");
  }
  const { revision, base, tree, mergeBase, files, removed, components, manifestSha256 } = expected;
  const lines = files.reduce((n, f) => n + f.lines, 0);
  let aiLines = 0;
  for (const f of files) {
    let next = 1;
    for (const s of f.attribution) {
      if (
        s.start !== next ||
        !Number.isSafeInteger(s.end) ||
        s.end < s.start ||
        !["ai", "human"].includes(s.author)
      )
        throw Error("Invalid line span");
      if (s.author === "ai") {
        if (!s.model || !/^[a-f0-9]{64}$/.test(s.modelHash)) throw Error("Missing model receipt");
        aiLines += s.end - s.start + 1;
      }
      next = s.end + 1;
    }
    if (next !== f.lines + 1) throw Error("Incomplete attribution");
  }
  const subject = files.map((f) => ({ name: f.path, digest: { sha256: f.sha256 } }));
  subject.push({ name: manifestPath, digest: { sha256: manifestSha256 } });
  const sbom = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: { component: { type: "application", name: workspace, version: revision } },
    components: components.map((c) => ({ type: "library", name: c.name, version: c.version })),
  };
  const statement = {
    _type: "https://in-toto.io/Statement/v1",
    subject,
    predicateType: "urn:multica:r11:pull-request:v2",
    predicate: { workspace, revision, base, mergeBase, tree, files, removed, sbom, lines, aiLines },
  };
  if (!isDeepStrictEqual(JSON.parse(raw), statement))
    throw Error("Evidence does not match this pull request");
  return "AI-Provenance-Receipt: sha256:" + hash(raw);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, base, revision, file, key, workspace] = process.argv.slice(2);
  const expected = preparePullRequest(".", base, revision);
  if (mode === "prepare") console.log(JSON.stringify(expected));
  else if (mode === "verify") {
    const reply = JSON.parse(readFileSync(file, "utf8"));
    console.log(verifyPullRequest((reply.record ?? reply).payload, readFileSync(key), expected, workspace));
  } else throw Error("Use prepare BASE HEAD or verify BASE HEAD RECEIPT PUBLIC_KEY WORKSPACE");
}
