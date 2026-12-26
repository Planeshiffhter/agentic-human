CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f44_tenant_updated
  ON agentic_human_firecracker_snapshot_pools_f44 (tenant_id, updated_at DESC);
