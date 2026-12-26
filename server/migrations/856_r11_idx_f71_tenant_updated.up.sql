CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f71_tenant_updated
  ON agentic_human_dep_migrations_f71 (tenant_id, updated_at DESC);
