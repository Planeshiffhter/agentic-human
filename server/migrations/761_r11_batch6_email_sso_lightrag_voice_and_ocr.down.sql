-- Rollback Migration 761: R11 Batch 6 (R11-F26 through R11-F30)
DROP TABLE IF EXISTS agentic_human_batch6_usage_ledger;
DROP TABLE IF EXISTS agentic_human_ocr_extraction_jobs_f30;
DROP TABLE IF EXISTS agentic_human_audio_media_sessions_f29;
DROP TABLE IF EXISTS agentic_human_graph_sync_entities_f28;
DROP TABLE IF EXISTS agentic_human_enterprise_scim_sync_f27;
DROP TABLE IF EXISTS agentic_human_comms_delivery_log_f26;
