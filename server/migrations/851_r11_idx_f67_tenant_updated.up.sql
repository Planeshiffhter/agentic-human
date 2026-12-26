CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f67_tenant_updated
  ON agentic_human_swebench_evals_f67 (tenant_id, updated_at DESC);
