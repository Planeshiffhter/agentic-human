-- Rollback Migration 764: R11 Batch 9 (R11-F41 through R11-F45)
DROP TABLE IF EXISTS agentic_human_batch9_usage_ledger;
DROP TABLE IF EXISTS agentic_human_cow_git_worktrees_f45;
DROP TABLE IF EXISTS agentic_human_firecracker_snapshot_pools_f44;
DROP TABLE IF EXISTS agentic_human_token_budget_breakers_f43;
DROP TABLE IF EXISTS agentic_human_speculative_patch_races_f42;
DROP TABLE IF EXISTS agentic_human_swarm_model_cascades_f41;
