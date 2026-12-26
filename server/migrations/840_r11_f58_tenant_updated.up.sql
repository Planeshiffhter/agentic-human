CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f58_tenant_updated
  ON agentic_human_ast_conflict_resolvers_f58 (tenant_id, updated_at DESC);
