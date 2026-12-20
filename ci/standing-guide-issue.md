# Standing Engineering & Verification Guide — `Planeshiffhter/agentic-human`

All contributors (human and AI) MUST follow the 4-layer 100% production standard documented in:
- `docs/engineering/verification.md`
- `docs/engineering/incidents.md`
- `docs/engineering/controls.md`
- `AGENTS.md` and `CONTRIBUTING.md`

### Non-Negotiable Rules
1. **Tracker Safety**: Always use `Part of #1 (<FIDs>)` or `Part of #2 (<FIDs>)` — never `Closes #1` or `Fixes #2`.
2. **Zero Shortcuts**: No volatile in-memory runtime adapters, no hardcoded signing secrets, no spoofable identity/role headers (`x-tenant-id`, `x-actor-id`, `x-actor-roles`, `x-actor-permissions`), no FNV-1a/MD5 placeholder hashes, and no skipped tests.
3. **4-Layer Completion**: Every feature ships SQL migration + live PostgreSQL repository, real cryptography + domain logic, centralized fail-closed auth + dedicated Zod routes + slug alias, and a mounted interactive CRUD page + positive/negative tests.
4. **Required CI Check**: `Agentic-Human Verification Gate` must be green before merging to `main`.
