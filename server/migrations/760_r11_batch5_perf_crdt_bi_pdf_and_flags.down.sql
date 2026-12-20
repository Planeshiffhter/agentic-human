-- Rollback migration 760: R11 Batch 5 (R11-F21 through R11-F25)

DROP TABLE IF EXISTS agentic_human_batch5_usage_ledger;
DROP TABLE IF EXISTS agentic_human_experiment_assignments_f25;
DROP TABLE IF EXISTS agentic_human_document_export_jobs_f24;
DROP TABLE IF EXISTS agentic_human_report_schedules_f23;
DROP TABLE IF EXISTS agentic_human_collab_crdt_snapshots_f22;
DROP TABLE IF EXISTS agentic_human_perf_benchmark_runs_f21;
