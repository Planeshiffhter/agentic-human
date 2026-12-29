# R11-F18 private vault

## Trust boundary

The browser generates a fresh 32-byte recovery key with Web Crypto. It imports the bytes as a nonextractable AES-GCM key, seals up to 8,000 UTF-8 bytes and binds the workspace, object UUID, epoch and key fingerprint as authenticated data. Each operation uses a new 96-bit IV. SHA-256 fingerprints identify high-entropy keys to prevent reuse across epochs. Never substitute a password for a generated key.

The web service receives ciphertext and public metadata. It never needs key bytes, plaintext, a plaintext hash or escrow credentials. The browser retains sensitive form state until the user clears it, changes workspace, successfully writes, loses permission or leaves the panel. Clipboard copies and the user's own password manager remain under user control. Use a trusted browser, a secure context and a private computer. A compromised client, extensions and maliciously served application code are outside this boundary.

## Ownership and recovery

Only the original workspace member can view or modify an object, subject to a fresh R08 decision. Generate a key and save it in a separate, trusted password manager before sealing. Retain the recorded key per object and version. There is no administrator override or reset for a lost key. An authorized replacement device can use the saved key. Rotate after removing a device by opening the current value locally and re-encrypting with a fresh key. Confirm the new version before retiring the prior key. Old keys cannot decrypt new envelopes. Revocation removes the current ciphertext from the active catalog. Older copies, backups and previously viewed secrets cannot be recalled.

## Service configuration

Configure R11_R08_ORIGIN and R11_R08_TOKEN as protected operator settings for the approved R08 Authzed CheckPermission gateway. Grant only check access. The HTTPS origin must have no path, credentials or redirects. An HTTP loopback fixture is allowed only with R11_TEST_LOOPBACK set to 1. The adapter calls /v1/permissions/check with fully consistent reads, resource r11_vault identified by workspace UUID slash user UUID, subject user and permission read, edit or delete. Verify the actual R08 schema and object bindings before rollout. Conditional decisions are denied. Only denials are cached for one second. Invalid replies, timeouts and unavailable configuration fail closed. Rotate service credentials independently of browser keys.

POST a version-one owner_only envelope to /api/v2/r11/e2ee-vault or its roadmap alias, using the object UUID as Idempotency-Key. Retry the exact ciphertext after a lost response. GET refreshes the caller's envelopes. PATCH requires action rotate, the expected version and a fresh envelope at the next epoch. DELETE requires action revoke and the exact expected version. Changes, audit checksums and usage writes commit together. Check history after conflicts or transport failures before resubmitting.

Legacy server-sealed records are excluded from this path. Do not reinterpret them as client-encrypted objects. Roll back by disabling vault writes and retaining encrypted versions. Never revert to accepting plaintext. A separate consented migration is needed for any preexisting server-sealed data.

## Verification

Run the F18 contract, batch 4 vault client and route tests, panel tests and R11 PostgreSQL integration suite with isolated fixtures. The suite checks authenticated rotation, stale updates, cross-workspace requests, unavailable policy, denial after revocation and usage rollback. The two-user browser test e2e/r11-vault.spec.ts checks unavailable configuration in CI and full rotation with an explicit local policy fixture. Verify R08 in an approved staging workspace with synthetic data before enabling the feature.
