CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f29_tenant_updated
  ON agentic_human_audio_media_sessions_f29 (tenant_id, updated_at DESC);
