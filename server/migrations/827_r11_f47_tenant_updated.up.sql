CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f47_tenant_updated
  ON agentic_human_ephemeral_preview_envs_f47 (tenant_id, updated_at DESC);
