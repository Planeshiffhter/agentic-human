CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f66_tenant_updated
  ON agentic_human_formal_verifications_f66 (tenant_id, updated_at DESC);
