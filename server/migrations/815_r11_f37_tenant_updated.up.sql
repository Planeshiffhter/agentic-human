CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f37_tenant_updated
  ON agentic_human_ecosystem_federation_links_f37 (tenant_id, updated_at DESC);
