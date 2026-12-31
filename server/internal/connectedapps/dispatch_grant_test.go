package connectedapps

import (
	"bytes"
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func TestDispatchScope(t *testing.T) {
	now := time.Now()
	id := func(b byte) pgtype.UUID { return pgtype.UUID{Valid: true, Bytes: [16]byte{b}} }
	req := db.AppActionRequest{ID: id(1), WorkspaceID: id(2), AgentID: id(3), TaskID: id(4), ApproverUserID: id(5), DecidedBy: id(5),
		Status: "approved", Kind: KindAction, AccountScope: "personal", ToolkitSlug: "mail", ToolSlug: "SEND", ActionClass: "send",
		ApprovedArguments: []byte(`{"body":"sensitive"}`), DecidedAt: pgtype.Timestamptz{Valid: true, Time: now},
		ExpiresAt: pgtype.Timestamptz{Valid: true, Time: now.Add(time.Minute)}}
	svc := Service{secret: bytes.Repeat([]byte{1}, 32), now: func() time.Time { return now }}
	sig := svc.signDecision(req)
	if body, err := svc.verifyDecision(req, sig); err != nil || bytes.Contains(body, []byte("sensitive")) {
		t.Fatal("missing or unsafe receipt")
	}
	for name, edit := range map[string]func(*db.AppActionRequest){
		"scope":     func(r *db.AppActionRequest) { r.AccountScope = "team" },
		"approver":  func(r *db.AppActionRequest) { r.DecidedBy = id(9) },
		"workspace": func(r *db.AppActionRequest) { r.WorkspaceID = id(9) },
		"task":      func(r *db.AppActionRequest) { r.TaskID = id(9) },
		"tool":      func(r *db.AppActionRequest) { r.ToolSlug = "OTHER" },
		"arguments": func(r *db.AppActionRequest) { r.ApprovedArguments = []byte("{}") },
		"withdrawn": func(r *db.AppActionRequest) { r.Status = "cancelled" },
	} {
		t.Run(name, func(t *testing.T) {
			changed := req
			edit(&changed)
			if _, err := svc.verifyDecision(changed, sig); err == nil {
				t.Fatal("accepted mutated decision")
			}
		})
	}
	now = req.ExpiresAt.Time
	if _, err := svc.verifyDecision(req, sig); err == nil {
		t.Fatal("accepted expired grant")
	}
}

func TestDispatchReservation(t *testing.T) {
	url := os.Getenv("R11_INTEGRATION_DATABASE_URL")
	if url == "" {
		t.Skip("requires disposable migrated PostgreSQL")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var ws, user, id pgtype.UUID
	if err = pool.QueryRow(ctx, "SELECT gen_random_uuid(),gen_random_uuid(),gen_random_uuid()").Scan(&ws, &user, &id); err != nil {
		t.Fatal(err)
	}
	svc := Service{q: db.New(pool), tx: pool, now: time.Now, secret: bytes.Repeat([]byte{2}, 32)}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO "user"(id,name,email) VALUES($1,'Approver',$2)`, user, util.UUIDToString(user)+"@example.invalid")
	defer pool.Exec(ctx, `DELETE FROM "user" WHERE id=$1`, user)
	exec("INSERT INTO workspace(id,name,slug) VALUES($1,'Workspace',$2)", ws, util.UUIDToString(ws))
	defer pool.Exec(ctx, "DELETE FROM workspace WHERE id=$1", ws)
	exec("INSERT INTO member(workspace_id,user_id,role) VALUES ($1,$2,'owner')", ws, user)
	exec(`INSERT INTO app_action_request(id,workspace_id,task_id,agent_id,approver_user_id,account_scope,
  toolkit_slug,tool_slug,status,decided_by,decided_at,approved_arguments,expires_at)
  VALUES ($1,$2,gen_random_uuid(),gen_random_uuid(),$3,'personal','mail','SEND','approved',$3,now(),'{"body":"sensitive"}',now()+interval '5 minutes')`, id, ws, user)
	defer pool.Exec(ctx, "DELETE FROM app_action_request WHERE id=$1", id)
	key := "dispatch/" + util.UUIDToString(id)
	defer pool.Exec(ctx, "DELETE FROM agentic_human_core_f05_state_f05 WHERE id=$1", key)
	r, err := svc.q.GetAppActionRequest(ctx, db.GetAppActionRequestParams{ID: id, WorkspaceID: ws})
	if err != nil {
		t.Fatal(err)
	}
	sig := svc.signDecision(r)
	check := checkSocket(t, ctx, &svc, r, sig)
	exec("UPDATE app_action_request SET account_scope='team' WHERE id=$1", id)
	check(false)
	if err := svc.reserveDispatch(ctx, r, sig); !errors.Is(err, errDispatch) {
		t.Fatalf("stale grant: %v", err)
	}
	exec("UPDATE app_action_request SET account_scope='personal' WHERE id=$1", id)
	check(true)
	start := make(chan struct{})
	results := make(chan error, 8)
	for range cap(results) {
		go func() { <-start; results <- svc.reserveDispatch(ctx, r, sig) }()
	}
	close(start)
	successes := 0
	for range cap(results) {
		if err := <-results; err == nil {
			successes++
		} else if !errors.Is(err, errDispatch) {
			t.Error(err)
		}
	}
	check(false)
	if successes != 1 {
		t.Fatalf("expected one reservation, got %d", successes)
	}
	if err := svc.reserveDispatch(ctx, r, sig); !errors.Is(err, errDispatch) {
		t.Fatalf("replayed grant: %v", err)
	}
	var payload []byte
	if err := pool.QueryRow(ctx, `SELECT payload_json FROM agentic_human_core_f05_state_f05
  WHERE id=$1 AND tenant_id=$2 AND status='consumed'`, key, util.UUIDToString(ws)).Scan(&payload); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(payload, []byte("sensitive")) {
		t.Fatal("raw arguments stored")
	}
	tenant := util.UUIDToString(ws)
	first, err := svc.VerifyDispatchHistory(ctx, tenant, "")
	if err != nil || first == "" {
		t.Fatalf("first record: %v", err)
	}
	var another pgtype.UUID
	err = pool.QueryRow(ctx, `INSERT INTO app_action_request(workspace_id,task_id,agent_id,approver_user_id,account_scope,
 toolkit_slug,tool_slug,status,decided_by,decided_at,approved_arguments,expires_at)
 VALUES ($1,gen_random_uuid(),gen_random_uuid(),$2,'personal','mail','SEND','approved',$2,now(),'{}',now()+interval '5 minutes') RETURNING id`, ws, user).Scan(&another)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(ctx, "DELETE FROM app_action_request WHERE id=$1", another)
	key2 := "dispatch/" + util.UUIDToString(another)
	defer pool.Exec(ctx, "DELETE FROM agentic_human_core_f05_state_f05 WHERE id=$1", key2)
	other, err := svc.q.GetAppActionRequest(ctx, db.GetAppActionRequestParams{ID: another, WorkspaceID: ws})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.reserveDispatch(ctx, other, svc.signDecision(other)); err != nil {
		t.Fatal(err)
	}
	second, err := svc.VerifyDispatchHistory(ctx, tenant, first)
	if err != nil || second == first {
		t.Fatalf("broken link: %v", err)
	}
	exec(`UPDATE agentic_human_core_f05_state_f05 SET payload_json=payload_json || '{"requestedScope":"team"}' WHERE id=$1`, key)
	if _, err = svc.VerifyDispatchHistory(ctx, tenant, second); !errors.Is(err, errDispatch) {
		t.Errorf("modified receipt: %v", err)
	}
	exec("UPDATE agentic_human_core_f05_state_f05 SET payload_json=$1::jsonb WHERE id=$2", string(payload), key)
	exec("DELETE FROM agentic_human_core_f05_state_f05 WHERE id=$1", key2)
	if _, err = svc.VerifyDispatchHistory(ctx, tenant, second); !errors.Is(err, errDispatch) {
		t.Errorf("lost tail: %v", err)
	}
}
