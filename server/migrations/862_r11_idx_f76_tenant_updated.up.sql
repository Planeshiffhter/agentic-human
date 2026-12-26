CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f76_tenant_updated
  ON agentic_human_finops_velocity_f76 (tenant_id, updated_at DESC);
