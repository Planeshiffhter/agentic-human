CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f22_tenant_updated
  ON agentic_human_collab_crdt_snapshots_f22 (tenant_id, updated_at DESC);
