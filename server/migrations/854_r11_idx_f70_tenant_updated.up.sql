CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f70_tenant_updated
  ON agentic_human_rebac_path_policies_f70 (tenant_id, updated_at DESC);
