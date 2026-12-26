CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_replay_position
  ON agentic_human_core_f04_state_f04 (tenant_id, version DESC);
