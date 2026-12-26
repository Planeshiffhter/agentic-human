CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f41_tenant_updated
  ON agentic_human_swarm_model_cascades_f41 (tenant_id, updated_at DESC);
