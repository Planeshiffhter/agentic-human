#!/usr/bin/env bash
set -euo pipefail

REPO="${1:-Planeshiffhter/agentic-human}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Applying main branch ruleset to ${REPO} using local gh auth session..."
gh auth status >/dev/null
gh api \
  --method POST \
  -H "Accept: application/vnd.github+json" \
  "/repos/${REPO}/rulesets" \
  --input "${SCRIPT_DIR}/main-rules.json"
echo "Ruleset applied cleanly."
