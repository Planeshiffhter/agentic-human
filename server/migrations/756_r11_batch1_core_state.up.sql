-- Batch 1 (R11-F01 through R11-F05) normalized tenant-scoped PostgreSQL tables
-- Part of #1 (R11-F01, R11-F02, R11-F03, R11-F04, R11-F05)

CREATE TABLE IF NOT EXISTS agentic_human_core_f01_state_f01 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_f01_tenant_updated
  ON agentic_human_core_f01_state_f01 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_core_f02_state_f02 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_f02_tenant_updated
  ON agentic_human_core_f02_state_f02 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_core_f02_usage_ledger (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  units_consumed INTEGER NOT NULL CHECK (units_consumed >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_f02_usage_tenant_created
  ON agentic_human_core_f02_usage_ledger (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_core_f03_state_f03 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_f03_tenant_updated
  ON agentic_human_core_f03_state_f03 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_core_f04_state_f04 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  prev_checksum TEXT NOT NULL DEFAULT 'GENESIS',
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_f04_tenant_updated
  ON agentic_human_core_f04_state_f04 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_core_f05_state_f05 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  approval_seal TEXT NOT NULL,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_f05_tenant_updated
  ON agentic_human_core_f05_state_f05 (tenant_id, updated_at DESC);
