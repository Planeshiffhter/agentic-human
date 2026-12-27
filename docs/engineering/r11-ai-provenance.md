# Artifact provenance · R11-F69

Generate a signed in-toto statement for a committed UTF-8 JavaScript module and its declared human and AI line ranges. A CycloneDX component inventory is included in the signed bytes. Every line must belong to exactly one range.

## Configure signing

Set `R11_PROVENANCE_PRIVATE_KEY` on the web service to a protected Ed25519 PEM key. Give auditors the trusted public PEM separately. To test in private storage outside the checkout, use `openssl genpkey -algorithm ED25519 -out signer.pem` and `openssl pkey -in signer.pem -pubout -out public.pem`. Never commit a private key. The CI web process generates an ephemeral key for browser coverage. Missing configuration fails closed.

## Make and verify a receipt

1. Commit `ci/provenance.json` alongside the source. It contains `path`, an array `components` of library names and versions, and the ordered `attribution` spans. Each span has one-based inclusive `start` and `end` and `author` equal to `human` or `ai`. AI entries also require `model`.
2. Run `node scripts/r11-ai-provenance.mjs prepare COMMIT src/math.mjs > report.json`. Review the manifest and commit before signing. Treat this file as sensitive. It contains the source.
3. In **Artifact provenance** enter the full Git commit from a trusted checkout and submit the report as workspace administrator. The server validates the digest and coverage and signs the statement containing the workspace, commit, source digest, inventory and attribution. The receipt excludes raw source bytes.
4. Copy the expanded receipt JSON to `receipt.json` or save the POST response. Verify independently on the trusted checkout with `node scripts/r11-ai-provenance.mjs verify COMMIT src/math.mjs receipt.json public.pem WORKSPACE_UUID`. Successful verification prints the receipt trailer. Regenerate after any rebase or metadata edit.

## Recovery

Retry a lost reply using identical content and the same idempotency key. A ledger failure rolls back the receipt. Archive previous public keys by key ID when rotating. Deploy the replacement private key and verify a fresh receipt with a new request key. Suspend signing if the key is unavailable or compromised. Roll back the deployment with publishing disabled and preserve the receipts. No schema change is needed.

The signature authenticates an approved declaration. It cannot infer authorship or establish SLSA certification. The input limit is 128 KiB per module. Treat incomplete dependency lists and untrusted declarations as a review failure.
