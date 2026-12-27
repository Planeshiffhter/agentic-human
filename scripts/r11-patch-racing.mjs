import { pathToFileURL } from "node:url";
import { blob, git, pin, suite, trial } from "./r11-trial.mjs";

export async function race(repo, revision, path, tests, commits) {
  if (commits.length !== 3 || new Set(commits).size !== 3) throw Error("Three distinct candidate commits required");
  const spec = suite(repo, revision, path, tests);
  const inputs = commits.map(commit => {
    const parents = git(repo, "rev-list", "--parents", "-1", pin(commit)).trim().split(" ");
    const changes = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", revision, commit, "--");
    if (parents.length !== 2 || parents[1] !== revision || changes !== path + "\n") throw Error("Candidate must change only the named module from the pinned parent");
    const stat = git(repo, "diff", "--no-ext-diff", "--no-textconv", "--numstat", revision, commit, "--", path).split("\t");
    const diffLines = Number(stat[0]) + Number(stat[1]);
    if (!Number.isInteger(diffLines) || diffLines < 1 || diffLines > 250) throw Error("Patch too large or empty");
    return { commit, diffLines, source: blob(repo, commit, path) };
  });
  const baseline = await trial(spec, spec.source);
  if (baseline.outcome !== "fail") throw Error("Reproduce the defect before starting a race");
  const candidates = await Promise.all(inputs.map(async ({ commit, diffLines, source }) =>
    ({ commit, diffLines, ...await trial(spec, source) })));
  return { schemaVersion: 1, priority: "P0", revision, base: revision, path, baseline, candidates };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [revision, path, tests, ...commits] = process.argv.slice(2);
  console.log(JSON.stringify(await race(".", revision, path, tests, commits)));
}
