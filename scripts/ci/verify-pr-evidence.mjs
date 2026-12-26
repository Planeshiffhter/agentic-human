#!/usr/bin/env node
/**
 * Fail-closed PR evidence, diff security/quality, and JSON test report validator.
 * Usage:
 *   node scripts/ci/verify-pr-evidence.mjs [--pr-body <file>] [--diff <file>] [--test-report <file>]
 */
import fs from "node:fs";
import process from "node:process";

const MASTER_TRACKER_IDS = ["1", "2"];

export function validatePrBody(content) {
  const errors = [];
  if (!content || !content.trim()) {
    return ["PR body is empty"];
  }

  const requiredSections = [
    "## Summary",
    "## Acceptance Evidence",
    "## Negative-Case / Before-Fix Proof",
    "## Verification Commands & Results",
    "## Checklist",
  ];
  for (const section of requiredSections) {
    if (!content.includes(section)) {
      errors.push(`Missing required PR template section: ${section}`);
    }
  }

  // (a) Unchecked checklist items
  if (/^\s*-\s*\[\s\]\s+/m.test(content)) {
    errors.push("PR checklist contains unchecked items (- [ ])");
  }

  // (b) Auto-close keywords on master tracker issues
  for (const trackerId of MASTER_TRACKER_IDS) {
    const closePattern = new RegExp(
      `\\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\\s+#${trackerId}\\b`,
      "i"
    );
    if (closePattern.test(content)) {
      errors.push(
        `Forbidden auto-close keyword targeting master tracker #${trackerId}; use "Part of #${trackerId} (<FEATURE_IDs>)"`
      );
    }
  }

  // (c) Negative-case / before-fix proof must contain concrete non-placeholder content
  const negMatch = content.match(
    /## Negative-Case \/ Before-Fix Proof([\s\S]*?)(?:\n## |\s*$)/
  );
  if (!negMatch || negMatch[1].trim().length < 25) {
    errors.push("Missing substantive Negative-Case / Before-Fix Proof details");
  }

  return errors;
}

export function validateDiff(diffText) {
  const errors = [];
  if (typeof diffText !== "string") {
    return ["Diff input must be a string"];
  }

  let currentFile = "";
  const lines = diffText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith("+") || line.startsWith("+++")) {
      continue;
    }
    const added = line.slice(1);
    const isTestFile = /\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/.test(currentFile);
    const isValidatorSelf = currentFile.endsWith("scripts/ci/verify-pr-evidence.mjs");
    const isDocFile = /\.(?:md|txt)$/i.test(currentFile);
    if (isValidatorSelf || isDocFile) {
      continue;
    }

    // (d) Hidden test bypasses & unresolved TODO/FIXME
    if (/\b(?:it|test|describe)\.(?:skip|only)\s*\(/.test(added)) {
      errors.push(`${currentFile}: forbidden skipped/focused test directive: ${added.trim()}`);
    }
    if (
      currentFile.startsWith(".github/workflows/") &&
      /continue-on-error\s*:\s*true/.test(added)
    ) {
      errors.push(`${currentFile}: forbidden continue-on-error: true in workflow`);
    }
    if (!isTestFile && /\b(?:TODO|FIXME)\b/.test(added)) {
      errors.push(`${currentFile}: unresolved TODO/FIXME in added source line: ${added.trim()}`);
    }

    // (e) Spoofable identity/role headers read in API handlers
    const isApiHandler =
      /(?:^|\/)(?:app\/api|routes?)\//.test(currentFile) && !isTestFile;
    if (
      isApiHandler &&
      /\.headers\.get\(\s*["'`](?:x-actor-roles|x-actor-permissions|x-actor-id|x-tenant-id)["'`]\s*\)/i.test(
        added
      )
    ) {
      errors.push(
        `${currentFile}: spoofable raw identity/role header read directly in API handler: ${added.trim()}`
      );
    }

    // (f) Non-cryptographic placeholder hashes (FNV-1a / MD5 / toy hashes)
    if (
      !isTestFile &&
      (/(?:0x811c9dc5|2166136261|fnv1a|fnv-1a)/i.test(added) ||
        /createHash\(\s*["'`]md5["'`]\s*\)/i.test(added))
    ) {
      errors.push(
        `${currentFile}: forbidden non-cryptographic placeholder hash (FNV-1a/MD5): ${added.trim()}`
      );
    }
  }

  return errors;
}

export function validateTestReport(reportObj) {
  const errors = [];
  if (!reportObj || typeof reportObj !== "object") {
    return ["Test report JSON is missing or invalid"];
  }

  // Support Vitest JSON reporter format AND normalized generic format
  const numTotal =
    typeof reportObj.numTotalTests === "number"
      ? reportObj.numTotalTests
      : typeof reportObj.total === "number"
        ? reportObj.total
        : null;
  const numFailed =
    typeof reportObj.numFailedTests === "number"
      ? reportObj.numFailedTests
      : typeof reportObj.failed === "number"
        ? reportObj.failed
        : null;
  const numPending =
    typeof reportObj.numPendingTests === "number"
      ? reportObj.numPendingTests
      : typeof reportObj.skipped === "number"
        ? reportObj.skipped
        : 0;
  const numTodo =
    typeof reportObj.numTodoTests === "number" ? reportObj.numTodoTests : 0;

  if (numTotal === null || numFailed === null) {
    errors.push("Test report missing required test count fields (numTotalTests/numFailedTests)");
    return errors;
  }
  if (numTotal <= 0) {
    errors.push("Test report is empty (0 tests executed)");
  }
  if (numFailed > 0) {
    errors.push(`Test report has ${numFailed} failing test(s)`);
  }
  if (numPending > 0 || numTodo > 0) {
    errors.push(`Test report has ${numPending + numTodo} skipped/todo test(s)`);
  }
  if (reportObj.success === false) {
    errors.push("Test report indicates overall success=false");
  }

  return errors;
}

function parseArgs(argv) {
  const opts = { prBody: null, diff: null, testReport: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--pr-body") opts.prBody = argv[++i];
    else if (arg === "--diff") opts.diff = argv[++i];
    else if (arg === "--test-report") opts.testReport = argv[++i];
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.prBody && !opts.diff && !opts.testReport) {
    console.error(
      "Usage: node scripts/ci/verify-pr-evidence.mjs [--pr-body <file>] [--diff <file>] [--test-report <file>]"
    );
    process.exit(1);
  }

  const allErrors = [];

  if (opts.prBody) {
    if (!fs.existsSync(opts.prBody)) {
      allErrors.push(`PR body file not found: ${opts.prBody}`);
    } else {
      allErrors.push(...validatePrBody(fs.readFileSync(opts.prBody, "utf8")));
    }
  }

  if (opts.diff) {
    if (!fs.existsSync(opts.diff)) {
      allErrors.push(`Diff file not found: ${opts.diff}`);
    } else {
      allErrors.push(...validateDiff(fs.readFileSync(opts.diff, "utf8")));
    }
  }

  if (opts.testReport) {
    if (!fs.existsSync(opts.testReport)) {
      allErrors.push(`Test report file not found: ${opts.testReport}`);
    } else {
      try {
        const parsed = JSON.parse(fs.readFileSync(opts.testReport, "utf8"));
        allErrors.push(...validateTestReport(parsed));
      } catch (err) {
        allErrors.push(`Failed to parse test report JSON: ${err.message}`);
      }
    }
  }

  if (allErrors.length > 0) {
    console.error("PR EVIDENCE GATE FAILED:");
    for (const e of allErrors) {
      console.error(`  - ${e}`);
    }
    process.exit(1);
  }

  console.log("PR EVIDENCE GATE PASSED");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
