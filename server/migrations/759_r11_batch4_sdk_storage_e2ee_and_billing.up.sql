-- Migration 759: R11 Batch 4 (R11-F16 through R11-F20)
-- Part of #1 (R11-F16, R11-F17, R11-F18, R11-F19, R11-F20)
-- Strictly idempotent DDL with tenant isolation, idempotency keys, optimistic locking, and immutable usage ledger.

CREATE TABLE IF NOT EXISTS agentic_human_api_key_grants_f16 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f16_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f16_tenant_updated
  ON agentic_human_api_key_grants_f16 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_storage_partition_catalog_f17 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f17_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f17_tenant_updated
  ON agentic_human_storage_partition_catalog_f17 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_security_audit_ledger_f18 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f18_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f18_tenant_updated
  ON agentic_human_security_audit_ledger_f18 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_onboarding_progress_f19 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f19_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f19_tenant_updated
  ON agentic_human_onboarding_progress_f19 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_billing_entitlements_f20 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f20_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f20_tenant_updated
  ON agentic_human_billing_entitlements_f20 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_batch4_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  feature_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  units_consumed INTEGER NOT NULL DEFAULT 1,
  latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  record_id TEXT,
  audit_checksum TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_r11_batch4_usage_tenant_feature
  ON agentic_human_batch4_usage_ledger (tenant_id, feature_id, created_at DESC);
