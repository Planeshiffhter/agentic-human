CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f53_tenant_updated
  ON agentic_human_war_room_sessions_f53 (tenant_id, updated_at DESC);
