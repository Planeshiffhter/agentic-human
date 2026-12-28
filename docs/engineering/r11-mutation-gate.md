# Mutation gate · R11-F64

For each changed package, run `node scripts/r11-mutation-gate.mjs BASE_SHA HEAD_SHA src/math.mjs src/math.test.mjs > mutations.json` on a disposable offline worker without credentials. Use a trusted self-contained module and a colocated node:test file. Restrict execution to trusted code. Process limits do not provide hostile-code isolation.

Use a Git ancestor and the exact reviewed revision. The producer compares a zero-context diff to the TypeScript syntax tree. Only supported operators on changed lines are mutated. A clean suite is required before individual mutations. Each of 1–24 sites gets five seconds in its own directory. A surviving mutant or an incomplete run returns a nonzero exit code with a report for review. No eligible sites or a failed baseline abort the gate.

Open **Mutation gate**, enter the expected head hash and upload the JSON as a workspace administrator. The primary and alias APIs check the pinned inputs, distinct locations, source hashes and the common test digest. Inspect each recorded boundary and add a distinguishing test before rerunning. The score must exceed 80% with no known surviving mutants. Only completed runs receive a score. A 201 indicates storage, not approval.

For automated submissions use the workspace API credential with x-workspace-id. Rotate the credential by validating a replacement and revoking the old token. Never expose that credential to the worker. Reuse the same report and idempotency key to retry a lost response. Failure to record usage rolls back the receipt. Stop downstream release on outages. To roll back, disable publication and restore the prior service version while preserving history. No schema change is required.

This runner targets JavaScript modules. It provides concrete evidence for adding edge cases and does not invoke paid models or provision remote VMs.
