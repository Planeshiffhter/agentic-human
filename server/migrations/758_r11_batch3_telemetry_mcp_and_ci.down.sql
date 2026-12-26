-- Rollback migration 758: R11 Batch 3 (R11-F11 through R11-F15)

DROP TABLE IF EXISTS agentic_human_batch3_usage_ledger;
DROP TABLE IF EXISTS agentic_human_ci_quality_snapshots_f15;
DROP TABLE IF EXISTS agentic_human_search_sync_checkpoints_f14;
DROP TABLE IF EXISTS agentic_human_cloudevents_outbox_f13;
DROP TABLE IF EXISTS agentic_human_mcp_tool_invocations_f12;
DROP TABLE IF EXISTS agentic_human_telemetry_slo_windows_f11;
