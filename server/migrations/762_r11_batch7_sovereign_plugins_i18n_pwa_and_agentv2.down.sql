-- Rollback Migration 762: R11 Batch 7 (R11-F31 through R11-F35)
DROP TABLE IF EXISTS agentic_human_batch7_usage_ledger;
DROP TABLE IF EXISTS agentic_human_autonomous_agent_runs_f35;
DROP TABLE IF EXISTS agentic_human_mobile_sync_cursors_f34;
DROP TABLE IF EXISTS agentic_human_i18n_override_bundles_f33;
DROP TABLE IF EXISTS agentic_human_installed_extensions_f32;
DROP TABLE IF EXISTS agentic_human_deployment_release_meta_f31;
