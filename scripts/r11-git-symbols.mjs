#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// Read only committed blobs. Ignore the checkout, project plugins and tsconfig.
export function graphSnapshot(cwd, repoSlug, revision, expectedVersion, prefix = "") {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repoSlug) || !/^(HEAD|[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision) ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
      (prefix && (!/^[\w./-]+$/.test(prefix) || prefix.startsWith("/") || prefix.split("/").includes("..")))) {
    throw new Error("Expected owner/repo, HEAD or full revision, current version and optional repository directory");
  }
  const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args],
    { cwd, timeout: 10000, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const commitSha = git("rev-parse", "--verify", revision + "^{commit}").trim();
  const files = new Map();
  let total = 0;
  const paths = git("ls-tree", "-rz", "--full-tree", commitSha, "--", ...(prefix ? [prefix] : []));
  for (const item of paths.split("\0")) {
    const matched = /^100(?:644|755) blob ([0-9a-f]+)\t(.+\.tsx?)$/.exec(item);
    if (!matched || matched[2].endsWith(".d.ts")) continue;
    const source = git("cat-file", "blob", matched[1]);
    total += Buffer.byteLength(source);
    if (files.size >= 500 || total > 4 * 1024 * 1024) throw new Error("Narrow the input scope");
    files.set("/" + matched[2], source);
  }
  const host = {
    getSourceFile: name => files.has(name) ? ts.createSourceFile(name, files.get(name), ts.ScriptTarget.Latest, true) : undefined,
    getDefaultLibFileName: () => "lib.d.ts", writeFile: () => {}, getCurrentDirectory: () => "/",
    getDirectories: () => [], fileExists: name => files.has(name), readFile: name => files.get(name),
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => "\n",
    resolveModuleNames(names, current) {
      return names.map(name => {
        if (!name.startsWith(".")) return undefined;
        const target = path.posix.resolve(path.posix.dirname(current), name).replace(/\.js$/, "");
        const found = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map(s => target + s).find(s => files.has(s));
        return found ? { resolvedFileName: found, extension: found.endsWith(".tsx") ? ts.Extension.Tsx : ts.Extension.Ts } : undefined;
      });
    },
  };
  const program = ts.createProgram([...files.keys()], { noLib: true, types: [], noEmit: true, jsx: ts.JsxEmit.Preserve }, host);
  if (program.getSyntacticDiagnostics().length) throw new Error("Resolve syntax errors before publishing");
  const checker = program.getTypeChecker();
  const symbols = [];
  const ids = new Map();
  const calls = [];
  const seen = new Set();
  const symbolEdges = [];
  function collect(node, caller) {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isClassDeclaration(node) ||
        ts.isVariableDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
        node.name && ts.isIdentifier(node.name)) {
      const symbol = checker.getSymbolAtLocation(node.name);
      if (symbol && !ids.has(symbol)) {
        const source = node.getSourceFile();
        const file = source.fileName.slice(1);
        const { line, character } = source.getLineAndCharacterOfPosition(node.name.getStart());
        const id = file + ":" + (line + 1) + ":" + (character + 1);
        ids.set(symbol, id);
        symbols.push({ id, path: file, name: node.name.text, line: line + 1 });
      }
      const variableFunction = ts.isVariableDeclaration(node) && node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer));
      if (variableFunction || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) caller = ids.get(symbol);
    }
    if (caller && ts.isCallExpression(node)) calls.push([caller, node.expression]);
    ts.forEachChild(node, child => collect(child, caller));
  }
  for (const source of program.getSourceFiles()) collect(source);
  for (const [fromSymbol, expression] of calls) {
    const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expression) ? expression.name : expression);
    if (!symbol) continue;
    const toSymbol = ids.get(symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
    if (!toSymbol) continue;
    const key = JSON.stringify([fromSymbol, toSymbol]);
    if (!seen.has(key)) symbolEdges.push({ fromSymbol, toSymbol, relation: "calls" });
    seen.add(key);
  }
  const snapshot = { schemaVersion: 1, repoSlug, commitSha, expectedVersion, indexerEngine: "typescript", symbols, symbolEdges };
  if (symbols.length > 3000 || symbolEdges.length > 8000 || Buffer.byteLength(JSON.stringify(snapshot)) > 1048576) {
    throw new Error("Graph exceeds workspace limits");
  }
  return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , slug, revision, version, prefix] = process.argv;
  process.stdout.write(JSON.stringify(graphSnapshot(process.cwd(), slug, revision, Number(version), prefix)));
}
