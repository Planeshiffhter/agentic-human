CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f56_tenant_updated
  ON agentic_human_sandbox_egress_firewalls_f56 (tenant_id, updated_at DESC);
