CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f69_tenant_updated
  ON agentic_human_ai_provenances_f69 (tenant_id, updated_at DESC);
