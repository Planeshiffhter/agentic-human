-- Batch 10 (R11-F46..R11-F50, Part of #2): DAG Decomposer, Preview Mesh, Hermetic Build Cache, Yjs Spec Canvas, Inline CRDT Diff Hunks

CREATE TABLE IF NOT EXISTS agentic_human_dag_task_decomposers_f46 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f46_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f46_tenant_updated
  ON agentic_human_dag_task_decomposers_f46 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_ephemeral_preview_envs_f47 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f47_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f47_tenant_updated
  ON agentic_human_ephemeral_preview_envs_f47 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_hermetic_build_caches_f48 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f48_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f48_tenant_updated
  ON agentic_human_hermetic_build_caches_f48 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_yjs_spec_canvases_f49 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f49_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f49_tenant_updated
  ON agentic_human_yjs_spec_canvases_f49 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_inline_diff_hunks_f50 (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  audit_checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_r11_f50_tenant_idem UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_r11_f50_tenant_updated
  ON agentic_human_inline_diff_hunks_f50 (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agentic_human_batch10_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  feature_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  units_consumed NUMERIC(12, 4) NOT NULL DEFAULT 1,
  latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  record_id UUID,
  audit_checksum TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_r11_batch10_ledger_tenant_created
  ON agentic_human_batch10_usage_ledger (tenant_id, created_at DESC);
