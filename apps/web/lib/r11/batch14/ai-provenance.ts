import { pullRequestStatement } from "./pr-statement";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { z } from "zod";
import { digest, revision } from "../release-artifact";
import { sha256Hex } from "../crypto";
import type { Decision } from "../release-receipts";
import { modulePath } from "../trial";

const name = z.string().regex(/^[a-zA-Z0-9@_+./-]{1,128}$/);
const report = z.object({
  schemaVersion: z.literal(1), revision,
  artifact: z.object({ revision, path: modulePath, bytes: z.string().min(1).max(174764), sha256: digest }).strict(),
  components: z.array(z.object({ name, version: name }).strict()).max(150),
  attribution: z.array(z.object({
    start: z.number().int().positive(), end: z.number().int().positive(),
    author: z.enum(["human", "ai"]), model: name.optional(),
  }).strict()).min(1).max(256),
}).strict();

export function evaluate(raw: unknown, workspace: string): Decision {
  if (typeof raw === "object" && raw && "schemaVersion" in raw && raw.schemaVersion === 2) {
    const pr = pullRequestStatement(raw, workspace);
    if (!pr) return { code: 400, error: "INVALID_PR_PROVENANCE" };
    return issue(pr);
  }
  const parsed = report.safeParse(raw);
  if (!parsed.success) return { code: 400, error: "INVALID_PROVENANCE" };
  const { revision, artifact, components, attribution } = parsed.data;
  if (revision !== artifact.revision) return { code: 409, error: "STALE_REVISION" };
  const bytes = Buffer.from(artifact.bytes, "base64");
  const source = bytes.toString("utf8");
  if (bytes.length > 131072 || bytes.toString("base64") !== artifact.bytes ||
      !Buffer.from(source).equals(bytes) || !source.trim() || source.includes("\0") ||
      sha256Hex(bytes) !== artifact.sha256 || new Set(components.map(c => c.name + ":" + c.version)).size !== components.length) {
    return { code: 400, error: "INVALID_SUBJECT" };
  }
  const lines = source.replace(/\n$/, "").split("\n").length;
  let start = 1, aiLines = 0;
  for (const span of attribution) {
    if (span.start !== start || span.end < start || (span.author === "ai") !== Boolean(span.model)) {
      return { code: 400, error: "INVALID_ATTRIBUTION" };
    }
    if (span.author === "ai") aiLines += span.end - start + 1;
    start = span.end + 1;
  }
  if (start !== lines + 1) return { code: 400, error: "UNACCOUNTED_LINES" };
  const sbom = { bomFormat: "CycloneDX", specVersion: "1.5", version: 1,
    metadata: { component: { type: "file", name: artifact.path, version: revision,
      hashes: [{ alg: "SHA-256", content: artifact.sha256 }] } },
    components: components.map(c => ({ type: "library", ...c })) };
  const statement = Buffer.from(JSON.stringify({
    _type: "https://in-toto.io/Statement/v1", subject: [{ name: artifact.path, digest: { sha256: artifact.sha256 } }],
    predicateType: "urn:multica:r11:source-attribution:v1",
    predicate: { workspace, revision, sbom, attribution, lines, aiLines },
  }));
  return issue({ statement, revision, artifactSha256: artifact.sha256, lines, aiLines });
}

function issue({ statement, revision, artifactSha256, lines, aiLines }: {
  statement: Buffer; revision: string; artifactSha256: string; lines: number; aiLines: number;
}): Decision {
  const pem = process.env.R11_PROVENANCE_PRIVATE_KEY;
  if (!pem) return { code: 503, error: "SIGNER_UNAVAILABLE" };
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ed25519") return { code: 503, error: "SIGNER_UNAVAILABLE" };
  const keyId = sha256Hex(createPublicKey(key).export({ format: "der", type: "spki" }));
  return { status: "signed", payload: {
    revision, artifactSha256, lines, aiLines, keyId, algorithm: "Ed25519",
    statementBase64: statement.toString("base64"), signature: sign(null, statement, key).toString("base64"),
    commitTrailer: "AI-Provenance-Receipt: sha256:" + sha256Hex(statement),
  } };
}
