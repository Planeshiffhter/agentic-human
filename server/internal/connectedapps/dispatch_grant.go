package connectedapps

import (
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

var errDispatch = errors.New("approval is missing, stale, changed or already consumed")

// Separate the signing key from task tokens. Only a decision from the
// human approval endpoint can issue a grant.
func dispatchKey(secret []byte) ed25519.PrivateKey {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte("multica/connected-apps/dispatch/v1"))
	return ed25519.NewKeyFromSeed(mac.Sum(nil))
}

func decisionPayload(r db.AppActionRequest) ([]byte, error) {
	if !r.WorkspaceID.Valid || !r.ID.Valid || !r.AgentID.Valid || !r.ApproverUserID.Valid || r.ApproverUserID != r.DecidedBy ||
		r.Kind != KindAction || r.Status != "approved" || !r.DecidedAt.Valid || !r.ExpiresAt.Valid || r.ToolSlug == "" ||
		r.ToolkitSlug == "" || r.ActionClass == "" || r.AccountScope == "" || !json.Valid(r.ApprovedArguments) || len(r.Result) > 0 {
		return nil, errDispatch
	}
	hash := sha256.Sum256(r.ApprovedArguments)
	// encoding/json sorts map keys, so re-encoding the receipt from jsonb
	// does not depend on PostgreSQL's key order. Never retain raw arguments.
	return json.Marshal(map[string]string{
		"protocol": "r11.connected-apps.v1", "workspaceId": util.UUIDToString(r.WorkspaceID),
		"requestId": util.UUIDToString(r.ID), "approvedBy": util.UUIDToString(r.DecidedBy),
		"agentId": util.UUIDToString(r.AgentID), "taskId": util.UUIDToString(r.TaskID),
		"issueId": util.UUIDToString(r.IssueID), "chatSessionId": util.UUIDToString(r.ChatSessionID),
		"toolkit": r.ToolkitSlug, "toolName": r.ToolSlug, "requestedScope": r.AccountScope,
		"actionClass": r.ActionClass, "argumentsHash": hex.EncodeToString(hash[:]),
		"decidedAt": r.DecidedAt.Time.UTC().Format(time.RFC3339Nano),
		"expiresAt": r.ExpiresAt.Time.UTC().Format(time.RFC3339Nano),
	})
}

func (s *Service) signDecision(r db.AppActionRequest) []byte {
	body, err := decisionPayload(r)
	if err != nil || len(s.secret) == 0 {
		return nil
	}
	return ed25519.Sign(dispatchKey(s.secret), body)
}

func (s *Service) verifyDecision(r db.AppActionRequest, sig []byte) ([]byte, error) {
	body, err := decisionPayload(r)
	now := s.now()
	if err != nil || len(s.secret) == 0 || !now.Before(r.ExpiresAt.Time) || r.DecidedAt.Time.After(now.Add(5*time.Second)) ||
		!ed25519.Verify(dispatchKey(s.secret).Public().(ed25519.PublicKey), body, sig) {
		return nil, errDispatch
	}
	return body, nil
}

// Reserve before external I/O. A timeout can occur after a provider has
// applied the action, so a failed or ambiguous delivery also burns the grant.
func (s *Service) reserveDispatch(ctx context.Context, r db.AppActionRequest, sig []byte) error {
	if _, err := s.verifyDecision(r, sig); err != nil {
		return err
	}
	if s.tx == nil || !s.mayAct(ctx, r) {
		return errDispatch
	}
	tx, err := s.tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	workspace := util.UUIDToString(r.WorkspaceID)
	if _, err = tx.Exec(ctx, "SELECT set_config('r11.workspace_id',$1,true)", workspace); err != nil {
		return err
	}
	var allowed bool
	err = tx.QueryRow(ctx, `SELECT true FROM app_action_request a
  JOIN member m ON m.workspace_id=a.workspace_id AND m.user_id=a.decided_by
  WHERE a.id=$1 AND a.workspace_id=$2 AND a.status='approved' AND a.result IS NULL
  AND a.expires_at>clock_timestamp() FOR UPDATE OF a FOR SHARE OF m`, r.ID, r.WorkspaceID).Scan(&allowed)
	if err != nil || !allowed {
		return errDispatch
	}
	locked, err := s.q.WithTx(tx).GetAppActionRequest(ctx, db.GetAppActionRequestParams{ID: r.ID, WorkspaceID: r.WorkspaceID})
	if err != nil {
		return err
	}
	body, err := s.verifyDecision(locked, sig)
	if err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "r11.dispatch/"+workspace); err != nil {
		return err
	}
	var previous dispatchRecord
	err = tx.QueryRow(ctx, `SELECT id,version,payload_json,audit_checksum,approval_seal
 FROM agentic_human_core_f05_state_f05 WHERE tenant_id=$1 AND id LIKE 'dispatch/%'
 ORDER BY version DESC,id DESC LIMIT 1`, workspace).Scan(&previous.id, &previous.serial, &previous.payload, &previous.checksum, &previous.seal)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	receipt, err := s.sealReceipt(workspace, previous, body, sig)
	if err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO agentic_human_core_f05_state_f05
  (id,tenant_id,idempotency_key,status,payload_json,approval_seal,audit_checksum,version)
  SELECT $1,$2,$1,'consumed',$3::jsonb,$4,$5,$6 WHERE clock_timestamp() < $7
  ON CONFLICT DO NOTHING`, receipt.id, workspace, string(receipt.payload), receipt.seal, receipt.checksum, receipt.serial, r.ExpiresAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errDispatch
	}
	return tx.Commit(ctx)
}

// Link the grant to the previously committed receipt under the workspace
// lock. The signature covers both links and the SHA-256 digest of the human
// decision. This keeps the original grant independently verifiable.
type dispatchRecord struct {
	id, checksum, seal string
	serial             int
	payload            []byte
}

func (s *Service) checkReceipt(workspace string, row dispatchRecord) (string, error) {
	var fields map[string]string
	if err := json.Unmarshal(row.payload, &fields); err != nil {
		return "", errDispatch
	}
	if fields["workspaceId"] != workspace || "dispatch/"+fields["requestId"] != row.id ||
		fields["serial"] != strconv.Itoa(row.serial) || fields["protocol"] != "r11.connected-apps.v1" {
		return "", errDispatch
	}
	canonical, err := json.Marshal(fields)
	if err != nil {
		return "", err
	}
	sig, err := hex.DecodeString(row.seal)
	sum := sha256.Sum256(canonical)
	if err != nil || hex.EncodeToString(sum[:]) != row.checksum ||
		!ed25519.Verify(dispatchKey(s.secret).Public().(ed25519.PublicKey), canonical, sig) {
		return "", errDispatch
	}
	prev := fields["previous"]
	if (row.serial == 1 && prev != "") || (row.serial > 1 && len(prev) != 64) {
		return "", errDispatch
	}
	grant, err := hex.DecodeString(fields["grant"])
	if err != nil {
		return "", errDispatch
	}
	delete(fields, "previous")
	delete(fields, "serial")
	delete(fields, "grant")
	original, err := json.Marshal(fields)
	if err != nil || !ed25519.Verify(dispatchKey(s.secret).Public().(ed25519.PublicKey), original, grant) {
		return "", errDispatch
	}
	return prev, nil
}

func (s *Service) sealReceipt(workspace string, previous dispatchRecord, body, grant []byte) (dispatchRecord, error) {
	if previous.serial != 0 {
		if _, err := s.checkReceipt(workspace, previous); err != nil {
			return dispatchRecord{}, err
		}
	}
	var fields map[string]string
	if err := json.Unmarshal(body, &fields); err != nil {
		return dispatchRecord{}, err
	}
	next := previous.serial + 1
	fields["serial"] = strconv.Itoa(next)
	fields["previous"] = previous.checksum
	fields["grant"] = hex.EncodeToString(grant)
	payload, err := json.Marshal(fields)
	if err != nil {
		return dispatchRecord{}, err
	}
	sum := sha256.Sum256(payload)
	return dispatchRecord{id: "dispatch/" + fields["requestId"], serial: next, payload: payload, checksum: hex.EncodeToString(sum[:]),
		seal: hex.EncodeToString(ed25519.Sign(dispatchKey(s.secret), payload))}, nil
}

// VerifyDispatchHistory checks all receipts under a single snapshot. A caller
// holding an external checkpoint can detect truncation too. Use an empty tip
// only when establishing the initial checkpoint.
func (s *Service) VerifyDispatchHistory(ctx context.Context, workspace string, tip string) (string, error) {
	if s.tx == nil || workspace == "" || len(s.secret) == 0 {
		return "", errDispatch
	}
	tx, err := s.tx.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT set_config('r11.workspace_id',$1,true)", workspace); err != nil {
		return "", err
	}
	rows, err := tx.Query(ctx, `SELECT id,version,payload_json,audit_checksum,approval_seal,status,deleted_at IS NULL
  FROM agentic_human_core_f05_state_f05 WHERE tenant_id=$1 AND id LIKE 'dispatch/%' ORDER BY version,id`, workspace)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	current := ""
	serial := 0
	seen := tip == ""
	for rows.Next() {
		var row dispatchRecord
		var status string
		var visible bool
		if err := rows.Scan(&row.id, &row.serial, &row.payload, &row.checksum, &row.seal, &status, &visible); err != nil {
			return "", err
		}
		prev, err := s.checkReceipt(workspace, row)
		if err != nil || !visible || status != "consumed" || row.serial != serial+1 || prev != current {
			return "", errDispatch
		}
		current = row.checksum
		serial = row.serial
		seen = seen || tip == current
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if !seen {
		return "", errDispatch
	}
	return current, nil
}
