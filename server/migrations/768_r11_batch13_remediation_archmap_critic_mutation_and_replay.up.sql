-- Batch 13 (R11-F61 through R11-F65): PR Review Remediation, Codebase Archaeological Map,
-- Adversarial Critic & Red-Team Agent, Mutation-Testing Gate, Deterministic Replay & Flake Bisector.
-- Part of #2 (R11-F61, R11-F62, R11-F63, R11-F64, R11-F65).

CREATE TABLE IF NOT EXISTS agentic_human_pr_review_remediations_f61 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_r11_f61_tenant_updated
  ON agentic_human_pr_review_remediations_f61 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_codebase_arch_maps_f62 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_r11_f62_tenant_updated
  ON agentic_human_codebase_arch_maps_f62 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_adversarial_critics_f63 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_r11_f63_tenant_updated
  ON agentic_human_adversarial_critics_f63 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_mutation_gates_f64 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_r11_f64_tenant_updated
  ON agentic_human_mutation_gates_f64 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_deterministic_replays_f65 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_r11_f65_tenant_updated
  ON agentic_human_deterministic_replays_f65 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_batch13_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  feature_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 1,
  latency_ms DOUBLE PRECISION NOT NULL,
  actor_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_r11_batch13_ledger_tenant_recorded
  ON agentic_human_batch13_usage_ledger (tenant_id, recorded_at DESC);
