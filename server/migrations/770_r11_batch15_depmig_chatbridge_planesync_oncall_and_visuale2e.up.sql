-- Migration 770: R11 Batch 15 (R11-F71..R11-F75)
-- Part of #2: Dep/CVE Migration Swarms, R08 Chat Swarm Bridge, R40 Plane Epic Sync, R03 On-Call Triage, R15 Visual E2E

CREATE TABLE IF NOT EXISTS agentic_human_dep_migrations_f71 (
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
CREATE INDEX IF NOT EXISTS idx_f71_tenant_updated
  ON agentic_human_dep_migrations_f71 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_chat_swarm_bridges_f72 (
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
CREATE INDEX IF NOT EXISTS idx_f72_tenant_updated
  ON agentic_human_chat_swarm_bridges_f72 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_plane_epic_syncs_f73 (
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
CREATE INDEX IF NOT EXISTS idx_f73_tenant_updated
  ON agentic_human_plane_epic_syncs_f73 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_oncall_triages_f74 (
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
CREATE INDEX IF NOT EXISTS idx_f74_tenant_updated
  ON agentic_human_oncall_triages_f74 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_visual_e2es_f75 (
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
CREATE INDEX IF NOT EXISTS idx_f75_tenant_updated
  ON agentic_human_visual_e2es_f75 (tenant_id, updated_at DESC);

-- Append-only immutable usage ledger for Batch 15
CREATE TABLE IF NOT EXISTS agentic_human_batch15_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  feature_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 1,
  latency_ms NUMERIC(10, 3) NOT NULL DEFAULT 0,
  actor_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_batch15_usage_ledger_tenant
  ON agentic_human_batch15_usage_ledger (tenant_id, feature_id, created_at DESC);
