import { pathToFileURL } from "node:url";
import { readFileSync, statSync } from "node:fs";
import { blob, git, hash, pin, suite, trial } from "./r11-trial.mjs";

const ident = value => typeof value === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(value);
export async function benchmark(repo, revision, manifest) {
  const { corpus, version, cutoff, models, cases } = manifest;
  if (!ident(corpus) || !Number.isSafeInteger(version) || version < 1 || !Number.isSafeInteger(cutoff) || cutoff < 1 ||
      !Array.isArray(models) || !models.length || models.length > 3 || !models.every(ident) || new Set(models).size !== models.length ||
      !Array.isArray(cases) || !cases.length || cases.length > 10) throw Error("Invalid benchmark");
  pin(revision);
  git(repo, "cat-file", "-e", revision + "^{commit}");
  const used = new Set(), ids = new Set();
  const prepared = cases.map(({ id, base, solution, path, tests, predictions }) => {
    if (!ident(id) || ids.has(id) || !Array.isArray(predictions) || predictions.length !== models.length) throw Error("Invalid example");
    ids.add(id);
    for (const sha of [base, solution, ...predictions]) {
      if (used.has(pin(sha))) throw Error("Contaminated or duplicate commit");
      used.add(sha);
    }
    git(repo, "merge-base", "--is-ancestor", solution, revision);
    const timestamp = Number(git(repo, "show", "-s", "--format=%ct", base));
    if (!(timestamp > cutoff)) throw Error("Example predates model cutoff");
    const spec = suite(repo, base, path, tests);
    const sources = [solution, ...predictions].map(sha => {
      if (git(repo, "rev-list", "--parents", "-1", sha).trim() !== sha + " " + base ||
        git(repo, "diff", "--no-ext-diff", "--no-renames", "--name-only", base, sha, "--") !== path + "\n") {
        throw Error("Changes must apply only to the target without access to the answer or tests");
      }
      return blob(repo, sha, path);
    });
    return { id, base, solution, timestamp, path, tests, predictions, sources, spec };
  });
  const examples = [];
  for (const item of prepared) {
    const { id, base, solution, timestamp, path, predictions, sources, spec } = item;
    const before = await trial(spec, spec.source);
    const reference = await trial(spec, sources[0]);
    if (before.outcome !== "fail" || reference.outcome !== "pass" || before.tests !== reference.tests) throw Error("Invalid historical regression");
    const runs = [];
    for (let i = 0; i < models.length; i++) {
      runs.push({ model: models[i], commit: predictions[i], ...await trial(spec, sources[i+1]) });
    }
    examples.push({ id, base, solution, timestamp, path, before, reference, runs });
  }
  return { schemaVersion: 1, revision, snapshot: revision, corpus, version, cutoff, models, examples,
    manifestDigest: hash(JSON.stringify(manifest)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [revision, filename] = process.argv.slice(2);
  if (statSync(filename).size > 65536) throw Error("Manifest too large");
  console.log(JSON.stringify(await benchmark(".", revision, JSON.parse(readFileSync(filename, "utf8")))));
}
