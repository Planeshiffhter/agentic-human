#!/usr/bin/env bash
set -euo pipefail

REPO="${1:-Planeshiffhter/agentic-human}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Creating standing engineering guide issue on ${REPO} using local gh auth session..."
gh auth status >/dev/null
gh issue create \
  --repo "${REPO}" \
  --title "Standing Engineering & 4-Layer Verification Guide" \
  --body-file "${SCRIPT_DIR}/standing-guide-issue.md"
