CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f73_tenant_updated
  ON agentic_human_plane_epic_syncs_f73 (tenant_id, updated_at DESC);
