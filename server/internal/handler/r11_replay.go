package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// A message and its audit receipt must commit before either can be broadcast.
// Never include private transcripts or raw tool arguments in workspace history.
func (h *Handler) storeTaskMessages(ctx context.Context, workspace string, auditIssue bool, params db.CreateTaskMessagesParams) ([]db.CreateTaskMessagesRow, error) {
	if !auditIssue {
		return h.Queries.CreateTaskMessages(ctx, params)
	}
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var tenant string
	if err := tx.QueryRow(ctx, "SELECT set_config('r11.workspace_id', id::text, true) FROM workspace WHERE id=$1 FOR KEY SHARE", workspace).Scan(&tenant); err != nil {
		return nil, err
	}
	created, err := h.Queries.WithTx(tx).CreateTaskMessages(ctx, params)
	if err != nil {
		return nil, err
	}
	if len(created) > 0 {
		// Only inserted messages are returned, in daemon sequence order. Bulk
		// insert to avoid a round trip for every item in a large tool response.
		receipts := make([]map[string]any, 0, len(created))
		for _, row := range created {
			event, err := json.Marshal(row)
			if err != nil {
				return nil, err
			}
			digest := sha256.Sum256(event)
			kind := row.Type
			switch kind {
			case "thinking", "text", "tool_use", "tool_result", "error":
			default:
				kind = "event"
			}
			receipts = append(receipts, map[string]any{
				"kind": "daemon", "schemaVersion": 1, "runId": uuidToString(row.TaskID),
				"messageId": uuidToString(row.ID), "stepSummary": kind, "sequence": row.Seq,
				"sourceDigest": hex.EncodeToString(digest[:]), "observedAt": row.CreatedAt.Time.UTC(),
			})
		}
		payload, err := json.Marshal(receipts)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, `INSERT INTO agentic_human_core_f04_state_f04
			(id, tenant_id, idempotency_key, status, payload_json, audit_checksum)
			SELECT gen_random_uuid()::text, $1, 'daemon/' || (receipt->>'messageId'), 'observed', receipt, ''
			FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS events(receipt, ord)
			ORDER BY ord ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`, tenant, payload)
		if err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return created, nil
}
