CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f25_tenant_updated
  ON agentic_human_experiment_assignments_f25 (tenant_id, updated_at DESC);
