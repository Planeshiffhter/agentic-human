-- Migration 760: R11 Batch 5 (R11-F21 through R11-F25)
-- Part of #1 (R11-F21, R11-F22, R11-F23, R11-F24, R11-F25)
-- Strictly idempotent DDL with tenant isolation, idempotency keys, optimistic locking, and immutable usage ledger.

CREATE TABLE IF NOT EXISTS agentic_human_perf_benchmark_runs_f21 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f21_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f21_tenant_updated
  ON agentic_human_perf_benchmark_runs_f21 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_collab_crdt_snapshots_f22 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f22_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f22_tenant_updated
  ON agentic_human_collab_crdt_snapshots_f22 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_report_schedules_f23 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f23_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f23_tenant_updated
  ON agentic_human_report_schedules_f23 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_document_export_jobs_f24 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f24_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f24_tenant_updated
  ON agentic_human_document_export_jobs_f24 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_experiment_assignments_f25 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f25_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f25_tenant_updated
  ON agentic_human_experiment_assignments_f25 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_batch5_usage_ledger (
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

CREATE INDEX IF NOT EXISTS idx_r11_batch5_usage_tenant_feature
  ON agentic_human_batch5_usage_ledger (tenant_id, feature_id, created_at DESC);
