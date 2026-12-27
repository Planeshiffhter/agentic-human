import ts from "typescript";
import { pathToFileURL } from "node:url";
import { suite, git, pin, trial } from "./r11-trial.mjs";

const operators = new Map([["+", "-"], ["-", "+"], ["*", "/"], ["<", "<="], ["<=", "<"],
  [">", ">="], [">=", ">"], ["===", "!=="], ["!==", "==="], ["&&", "||"], ["||", "&&"]]);

export async function mutate(repo, base, revision, path, tests) {
  const spec = suite(repo, revision, path, tests);
  git(repo, "merge-base", "--is-ancestor", pin(base), revision);
  const diff = git(repo, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames",
    "--unified=0", base, revision, "--", path);
  const changes = [...diff.matchAll(/^@@ -[0-9,]+ \+(\d+)(?:,(\d+))? @@/gm)].map(m => [Number(m[1]), Number(m[2] ?? 1)]);
  if (!changes.length) throw Error("Target has no changed lines");
  const tree = ts.createSourceFile(path, spec.source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (tree.parseDiagnostics.length) throw Error("Source does not parse");
  const plans = [];
  function visit(node) {
    if (ts.isBinaryExpression(node)) {
      const token = node.operatorToken, start = token.getStart(tree);
      const pos = tree.getLineAndCharacterOfPosition(start);
      const from = token.getText(tree), to = operators.get(from);
      if (to && changes.some(([first, size]) => pos.line + 1 >= first && pos.line + 1 < first + size)) {
        plans.push({ line: pos.line + 1, column: pos.character + 1, from, to, start });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  if (plans.length < 1 || plans.length > 24) throw Error("Expected 1-24 supported changed operators");
  const baseline = await trial(spec, spec.source);
  if (baseline.outcome !== "pass") throw Error("The unmutated suite must pass first");
  const mutants = [];
  for (const { line, column, from, to, start } of plans.sort((a,b) => a.start - b.start)) {
    const text = spec.source.slice(0, start) + to + spec.source.slice(start + from.length);
    const result = await trial(spec, text);
    mutants.push({ line, column, from, to, ...result });
  }
  return { schemaVersion: 1, revision, base, head: revision, path, baseline, mutants };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, revision, path, tests] = process.argv.slice(2);
  const report = await mutate(".", base, revision, path, tests);
  console.log(JSON.stringify(report));
  if (report.mutants.some(m => m.outcome !== "fail" || m.tests !== report.baseline.tests)) process.exitCode = 1;
}
