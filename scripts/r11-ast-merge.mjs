import ts from "typescript";
import { pathToFileURL } from "node:url";
import { writeFileSync } from "node:fs";
import { hash, git, blob, suite, trial, pin } from "./r11-trial.mjs";

// Only resolve named top-level declarations with the same order in all snapshots.
// Preserve each declaration's leading comments. Changes to a shared declaration
// require review even if a textual merge could combine individual lines.
function declarations(text) {
  const file = ts.createSourceFile("change.mjs", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (file.parseDiagnostics.length) return null;
  const nodes = new Map();
  for (const stmt of file.statements) {
    let name;
    if (ts.isFunctionDeclaration(stmt)) name = stmt.name;
    if (ts.isVariableStatement(stmt) && stmt.declarationList.declarations.length === 1) {
      name = stmt.declarationList.declarations[0].name;
    }
    if (!name || !ts.isIdentifier(name) || !/^[a-zA-Z_$][a-zA-Z_$0-9]{0,99}$/.test(name.text) || nodes.has(name.text)) return null;
    nodes.set(name.text, stmt.getFullText(file));
  }
  if (!nodes.size || nodes.size > 200) return null;
  nodes.set("#tail", file.endOfFileToken.getFullText(file));
  if ([...nodes.values()].join("") !== text) return null;
  return nodes;
}
export function combine(base, left, right) {
  const [a, b, c] = [base, left, right].map(declarations);
  const keys = map => JSON.stringify([...map.keys()]);
  if (!a || !b || !c || keys(a) !== keys(b) || keys(a) !== keys(c)) return { conflicts: ["#structure"] };
  const conflicts = [], parts = [];
  for (const [name, original] of a) {
    const x = b.get(name), y = c.get(name);
    if (x === y || y === original) parts.push(x);
    else if (x === original) parts.push(y);
    else conflicts.push(name);
  }
  if (conflicts.length) return { conflicts };
  return { conflicts, text: parts.join("") };
}

export async function merge(repo, base, left, right, path, tests) {
  const spec = suite(repo, base, path, tests);
  if (new Set([base, left, right]).size !== 3 ||
    git(repo, "merge-base", "--all", pin(left), pin(right)).trim() !== base) throw Error("Invalid merge base");
  const sides = [left, right].map(rev => {
    if (git(repo, "diff", "--no-ext-diff", "--no-renames", "--name-only", base, rev, "--") !== path + "\n") {
      throw Error("Unreviewed changes outside target");
    }
    return blob(repo, rev, path);
  });
  const proposal = combine(spec.source, ...sides);
  const report = { schemaVersion: 1, revision: left, base, left, right, path, testDigest: spec.testDigest,
    inputs: [spec.source, ...sides].map(hash), conflicts: proposal.conflicts, run: null };
  if (proposal.conflicts.length) return { report };
  report.run = await trial(spec, proposal.text);
  return { report, text: report.run.outcome === "pass" ? proposal.text : undefined };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, left, right, path, tests, output] = process.argv.slice(2);
  const { report, text } = await merge(".", base, left, right, path, tests);
  if (text !== undefined) writeFileSync(output, text, { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify(report));
  if (text === undefined) process.exitCode = 1;
}
