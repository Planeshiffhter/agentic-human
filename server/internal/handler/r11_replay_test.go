package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestReportTaskMessagesAppendsReplayOnce(t *testing.T) {
	taskID := seedBatchTask(t, "audit-replay")
	batch := []any{
		map[string]any{"seq": 2, "type": "text", "content": "private-mark", "idempotency_key": "second"},
		map[string]any{"seq": 1, "type": "thinking", "content": "not-for-audit", "idempotency_key": "first"},
	}
	for range 2 {
		testutil.Call(t, testHandler.ReportTaskMessages, batchMessagesRequest(t, taskID, batch)).Want(http.StatusOK)
	}
	ctx := context.Background()
	rows, err := testHandler.DB.Query(ctx, `SELECT version, prev_checksum, audit_checksum, payload_json::text,
		(payload_json->>'sequence')::int, r11_replay_digest(r)
		FROM agentic_human_core_f04_state_f04 r WHERE payload_json->>'runId'=$1 ORDER BY version`, taskID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var prior string
	count := 0
	for rows.Next() {
		var position, seq int
		var previous, checksum, payload, expected string
		if err := rows.Scan(&position, &previous, &checksum, &payload, &seq, &expected); err != nil {
			t.Fatal(err)
		}
		count++
		if (count > 1 && previous != prior) || checksum != expected || seq != count || len(checksum) != 64 {
			t.Fatalf("invalid receipt at position %d, sequence %d", position, seq)
		}
		if strings.Contains(payload, "private-mark") || strings.Contains(payload, "not-for-audit") {
			t.Fatal("raw task content exposed in workspace replay")
		}
		prior = checksum
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("wanted two distinct receipts, got %d", count)
	}
}
