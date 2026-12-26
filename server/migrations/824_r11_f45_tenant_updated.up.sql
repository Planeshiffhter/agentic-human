CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f45_tenant_updated
  ON agentic_human_cow_git_worktrees_f45 (tenant_id, updated_at DESC);
