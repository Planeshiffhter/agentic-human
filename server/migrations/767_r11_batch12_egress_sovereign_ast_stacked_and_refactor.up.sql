-- Batch 12 (R11-F56 through R11-F60): Hardware Egress Firewall, Sovereign K8s Runner,
-- AST Semantic Conflict Resolver, Autonomous Stacked-PR Queue, Cross-Repo Refactorer.
-- Part of #2 (R11-F56, R11-F57, R11-F58, R11-F59, R11-F60).

CREATE TABLE IF NOT EXISTS agentic_human_sandbox_egress_firewalls_f56 (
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
CREATE INDEX IF NOT EXISTS idx_r11_f56_tenant_updated
  ON agentic_human_sandbox_egress_firewalls_f56 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_sovereign_k8s_runners_f57 (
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
CREATE INDEX IF NOT EXISTS idx_r11_f57_tenant_updated
  ON agentic_human_sovereign_k8s_runners_f57 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_ast_conflict_resolvers_f58 (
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
CREATE INDEX IF NOT EXISTS idx_r11_f58_tenant_updated
  ON agentic_human_ast_conflict_resolvers_f58 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_stacked_pr_queues_f59 (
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
CREATE INDEX IF NOT EXISTS idx_r11_f59_tenant_updated
  ON agentic_human_stacked_pr_queues_f59 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_cross_repo_refactors_f60 (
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
CREATE INDEX IF NOT EXISTS idx_r11_f60_tenant_updated
  ON agentic_human_cross_repo_refactors_f60 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_batch12_usage_ledger (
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
CREATE INDEX IF NOT EXISTS idx_r11_batch12_ledger_tenant_recorded
  ON agentic_human_batch12_usage_ledger (tenant_id, recorded_at DESC);
