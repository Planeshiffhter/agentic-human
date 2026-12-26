import assert from "node:assert/strict";
import test from "node:test";
import {
  validateDiff,
  validatePrBody,
  validateTestReport,
} from "./verify-pr-evidence.mjs";

const VALID_PR_BODY = `## Summary
- Tracker Reference: Part of #1 (R11-F01, R11-F02)

## Acceptance Evidence
| Feature ID | Layer 1 | Layer 2 | Layer 3 | Layer 4 |
|---|---|---|---|---|
| R11-F01 | PG migration | HMAC-SHA256 | Zod + Auth | Mounted UI |

## Negative-Case / Before-Fix Proof
- Verified 401 on spoofed headers, 403 on cross-tenant access, 400 on invalid Zod payload, and 409 on stale version.

## Verification Commands & Results
- Vitest JSON report passed with 0 failures and 0 skips.

## Checklist
- [x] Uses Part of #1
- [x] All 4 layers verified
`;

test("validatePrBody accepts a complete PR body using Part of #1", () => {
  assert.deepEqual(validatePrBody(VALID_PR_BODY), []);
});

test("validatePrBody rejects Closes #1 on master tracker", () => {
  const bad = VALID_PR_BODY.replace("Part of #1", "Closes #1");
  const errs = validatePrBody(bad);
  assert.ok(errs.some((e) => e.includes("master tracker #1")));
});

test("validatePrBody rejects unchecked checklist items", () => {
  const bad = VALID_PR_BODY.replace("- [x] Uses Part of #1", "- [ ] Uses Part of #1");
  const errs = validatePrBody(bad);
  assert.ok(errs.some((e) => e.includes("unchecked")));
});

test("validateDiff rejects spoofable headers, FNV-1a hashes, skipped tests, and continue-on-error", () => {
  const badDiff = [
    "+++ b/apps/web/app/api/v2/test/route.ts",
    '+const roles = request.headers.get("x-actor-roles");',
    "+const seed = 0x811c9dc5;",
    "+// TODO: fix later",
    "+++ b/apps/web/app/api/v2/test/route.test.ts",
    '+it.' + 'skip("should fail", () => {});',
    "+++ b/.github/workflows/ci.yml",
    "+      continue-on-error: true",
  ].join("\n");
  const errs = validateDiff(badDiff);
  assert.ok(errs.length >= 5, `Expected >=5 errors, got ${errs.length}: ${errs.join("; ")}`);
});

test("validateDiff accepts clean production diff", () => {
  const goodDiff = [
    "+++ b/apps/web/app/api/v2/r11/sync-hub/route.ts",
    "+export const runtime = 'nodejs';",
    "+const principal = await authenticateRequest(request);",
  ].join("\n");
  assert.deepEqual(validateDiff(goodDiff), []);
});

test("validateTestReport accepts passing non-empty Vitest JSON report", () => {
  assert.deepEqual(
    validateTestReport({
      success: true,
      numTotalTests: 24,
      numPassedTests: 24,
      numFailedTests: 0,
      numPendingTests: 0,
    }),
    []
  );
});

test("validateTestReport rejects empty, failing, or skipped JSON reports", () => {
  assert.ok(
    validateTestReport({ success: true, numTotalTests: 0, numFailedTests: 0 }).length > 0
  );
  assert.ok(
    validateTestReport({ success: false, numTotalTests: 10, numFailedTests: 1 }).length > 0
  );
  assert.ok(
    validateTestReport({
      success: true,
      numTotalTests: 10,
      numFailedTests: 0,
      numPendingTests: 1,
    }).length > 0
  );
});
