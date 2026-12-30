# R11-F19 resumable issue importer

From the workspace importer choose Launch or Bug triage, edit the sample and give the source a stable name. A file export can be pasted instead. Preview records the validation results. It creates zero issues. Choose Import first batch, then Resume import to process up to 25 rows per transaction. Refresh history after a reload or a lost response. Cancel remaining rows to discard pending data while preserving committed issues and the result report.

## Source formats

Use JSON arrays of objects with a string id, title and optional description and priority. CSV uses the same headers and supports quoted commas, doubled quotes, newlines and CRLF. Linear accepts an exported array or issues.nodes and maps priority codes zero through four. Markdown accepts bullets or checklists and uses the trimmed title digest for its ID. Identical Markdown titles share one identity. Use explicit IDs to preserve separate tasks with the same name.

The importer accepts up to 1,000 rows per preview and 262,144 characters in content within a 512 KiB request. Use multiple previews with the same source name for larger exports. The implementation consumes exports locally and requires no upstream token. No URL is fetched.

## API and recovery

POST to /api/v2/r11/onboarding-importer or /api/v2/agentic_human/zero-friction-importer-interactive-templates with a workspace session or scoped API token and a unique Idempotency-Key. For example

```json
{"sourceId":"sprint-one","templateName":"Planning","sourceFormat":"csv","content":"id,title\nT-1,Define release criteria"}
```

GET returns the current actor's latest 25 jobs in this workspace. PATCH with schemaVersion 1, the job id, expectedVersion and action resume. A cancel action accepts PATCH or DELETE. A 409 means another request changed the job or a retry key was used with different content. Refresh and use the new version. A 503 can be retried after recovery. Check the committed cursor first. An invalid file returns 400. An invalid row reports its one-based position and is skipped. Each committed batch returns a CloudEvent and GET supports a text/event-stream snapshot.

A mapping in agentic_human_onboarding_progress_f19 binds the workspace, source name and external ID. Retrying identical data reports duplicate and preserves the issue number. A changed row with an existing ID reports SOURCE_CHANGED. Review that issue manually before applying edits. Deleting a created issue does not free its mapping. Another importer cannot retrieve the original creator's mapped issue ID. Retry only failed rows with the same source name. Partial completion includes a per-row report. Normalized pending values are removed as they are processed or cancelled.

## Permissions and rollback

The R11 web role needs workspace membership and counter access, the existing F19 catalog and usage permissions, issue insert and returned ID access, and permission for the issue search_index_change trigger's upsert. The integration test uses a restricted database role to exercise these boundaries. Do not grant broad database ownership. Keep workspace tokens in the existing credential store and rotate through the existing session or PAT flow. No separate importer secret is used.

A workspace lock serializes overlapping batches. A failed usage write rolls back issue numbers, rows, mappings and progress together. Billing counts new issues only. To suspend imports disable the route or remove access, preserve the catalog and cancel queued work. Review mappings before retiring the importer. Automatic deletion of committed issues would discard changes made after import.

## Verification

Exercise the F19 contract, import source parser, batch routes, import panel and R11 PostgreSQL integration suite. The database test resumes from row 25 after a forced failure, races both URLs and confirms 27 issues for 27 usage units. Another test rejects untrusted workspace fields. The two-user browser spec e2e/r11-importer.spec.ts opens a fresh page after a batch and verifies the row report and membership removal. Set R11_MEASURE_LCP=1 for a local performance run. The isolated panel with real Go, Next, PostgreSQL and Redis services recorded 212, 96 and 116 ms on three navigations. Measure the full deployed dashboard independently.
