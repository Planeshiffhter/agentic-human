import { z } from "zod";
import { digest, revision } from "../release-artifact";
import { sha256Hex } from "../crypto";

const text = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^\P{Cc}+$/u);
const path = z
  .string()
  .min(1)
  .max(512)
  .refine((p) => !/[\p{Cc}\\]/u.test(p) && p.split("/").every((s) => s !== "" && s !== "." && s !== ".."));
const span = z.discriminatedUnion("author", [
  z.strictObject({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
    author: z.literal("human"),
  }),
  z.strictObject({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
    author: z.literal("ai"),
    model: text,
    modelHash: digest,
  }),
]);
const file = z.strictObject({
  path,
  mode: z.enum(["100644", "100755"]),
  sha256: digest,
  lines: z.number().int().nonnegative().max(2_000_000),
  attribution: z.array(span).max(512),
});
const report = z.strictObject({
  schemaVersion: z.literal(2),
  revision,
  base: revision,
  mergeBase: revision,
  tree: revision,
  manifestSha256: digest,
  files: z.array(file).max(256),
  removed: z.array(path).max(256),
  components: z.array(z.strictObject({ name: text, version: text })).max(500),
});

// A verifier must reproduce this declaration from an independent Git checkout.
// No source, shared secrets, or provider credentials enter the persisted record.
export function pullRequestStatement(raw: unknown, workspace: string) {
  const parsed = report.safeParse(raw);
  if (!parsed.success) return;
  const { revision, base, mergeBase, tree, manifestSha256, files, removed, components } = parsed.data;
  if (revision === base || revision === mergeBase || (!files.length && !removed.length)) return;
  const paths = [...files.map((f) => f.path), ...removed];
  if (
    paths.includes("ci/provenance.json") ||
    new Set(paths).size !== paths.length ||
    new Set(components.map((c) => JSON.stringify([c.name, c.version]))).size !== components.length
  )
    return;
  let lines = 0,
    aiLines = 0;
  for (const entry of files) {
    let next = 1;
    for (const block of entry.attribution) {
      if (block.start !== next || block.end < next || block.end > entry.lines) return;
      if (block.author === "ai") aiLines += block.end - block.start + 1;
      next = block.end + 1;
    }
    if (next !== entry.lines + 1) return;
    lines += entry.lines;
  }
  const subject = files.map((f) => ({ name: f.path, digest: { sha256: f.sha256 } }));
  subject.push({ name: "ci/provenance.json", digest: { sha256: manifestSha256 } });
  const sbom = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: { component: { type: "application", name: workspace, version: revision } },
    components: components.map((c) => ({ type: "library", ...c })),
  };
  const statement = Buffer.from(
    JSON.stringify({
      _type: "https://in-toto.io/Statement/v1",
      subject,
      predicateType: "urn:multica:r11:pull-request:v2",
      predicate: { workspace, revision, base, mergeBase, tree, files, removed, sbom, lines, aiLines },
    }),
  );
  return { statement, revision, lines, aiLines, artifactSha256: sha256Hex(statement) };
}
