-- Migration 761: R11 Batch 6 (R11-F26 through R11-F30)
-- Part of #1 (R11-F26, R11-F27, R11-F28, R11-F29, R11-F30)
-- Strictly idempotent DDL with tenant isolation, idempotency keys, optimistic locking, and immutable usage ledger.

CREATE TABLE IF NOT EXISTS agentic_human_comms_delivery_log_f26 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f26_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f26_tenant_updated
  ON agentic_human_comms_delivery_log_f26 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_enterprise_scim_sync_f27 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f27_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f27_tenant_updated
  ON agentic_human_enterprise_scim_sync_f27 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_graph_sync_entities_f28 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f28_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f28_tenant_updated
  ON agentic_human_graph_sync_entities_f28 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_audio_media_sessions_f29 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f29_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f29_tenant_updated
  ON agentic_human_audio_media_sessions_f29 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_ocr_extraction_jobs_f30 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f30_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f30_tenant_updated
  ON agentic_human_ocr_extraction_jobs_f30 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_batch6_usage_ledger (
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

CREATE INDEX IF NOT EXISTS idx_r11_batch6_usage_tenant_feature
  ON agentic_human_batch6_usage_ledger (tenant_id, feature_id, created_at DESC);
