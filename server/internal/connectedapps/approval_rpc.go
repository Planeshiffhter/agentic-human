package connectedapps

import (
	"context"
	"crypto/ed25519"
	"errors"
	"net"
	"os"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/wrapperspb"

	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const checkMethod = "/multica.approval.v1.Approval/Check"

type approvalChecker interface {
	Check(context.Context, *wrapperspb.BytesValue) (*wrapperspb.BoolValue, error)
}
type approvalRPC struct{ service *Service }

// Check is advisory. Never cache a positive decision or spend the grant here:
// dispatch performs a second, serialized check and a durable reservation.
func (rpc approvalRPC) Check(ctx context.Context, request *wrapperspb.BytesValue) (*wrapperspb.BoolValue, error) {
	raw := request.GetValue()
	if len(raw) != 32+ed25519.SignatureSize {
		return nil, status.Error(codes.InvalidArgument, "invalid approval proof")
	}
	s := rpc.service
	if s.tx == nil || s.q == nil {
		return nil, status.Error(codes.Unavailable, "approval store unavailable")
	}
	ws := pgtype.UUID{Bytes: [16]byte(raw[:16]), Valid: true}
	id := pgtype.UUID{Bytes: [16]byte(raw[16:32]), Valid: true}
	ctx, cancel := context.WithTimeout(ctx, 400*time.Millisecond)
	defer cancel()
	tx, err := s.tx.Begin(ctx)
	if err != nil {
		return nil, status.Error(codes.Unavailable, "approval store unavailable")
	}
	defer tx.Rollback(ctx)
	tenant := util.UUIDToString(ws)
	if _, err = tx.Exec(ctx, "SELECT set_config('r11.workspace_id',$1,true)", tenant); err != nil {
		return nil, status.Error(codes.Unavailable, "workspace unavailable")
	}
	// Lock the same rows as reserveDispatch. Revocations cannot overtake
	// the proof read. Never cache successful authorization between calls.
	var allowed bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (
   SELECT 1 FROM app_action_request a JOIN member m ON m.workspace_id=a.workspace_id AND m.user_id=a.decided_by
   WHERE a.workspace_id=$1 AND a.id=$2 AND a.status='approved' AND a.result IS NULL
   AND a.expires_at>clock_timestamp() AND NOT EXISTS (
    SELECT 1 FROM agentic_human_core_f05_state_f05
    WHERE tenant_id=$3 AND id=$4) FOR SHARE OF a,m)`, ws, id, tenant, "dispatch/"+util.UUIDToString(id)).Scan(&allowed)
	if err != nil {
		return nil, status.Error(codes.Unavailable, "cannot check approval receipt")
	}
	if !allowed {
		return wrapperspb.Bool(false), nil
	}
	latest, err := s.q.WithTx(tx).GetAppActionRequest(ctx, db.GetAppActionRequestParams{WorkspaceID: ws, ID: id})
	if err != nil {
		return wrapperspb.Bool(false), nil
	}
	if _, err = s.verifyDecision(latest, raw[32:]); err != nil {
		return wrapperspb.Bool(false), nil
	}
	// Release the database connection before the optional resumer makes
	// its own lookup. The join above already confirmed workspace membership.
	if err = tx.Rollback(ctx); err != nil {
		return nil, status.Error(codes.Unavailable, "approval check unavailable")
	}
	if latest.TaskID.Valid && s.resumer != nil && !s.resumer.CanActFor(ctx, ws, latest.AgentID, latest.ApproverUserID) {
		return wrapperspb.Bool(false), nil
	}
	return wrapperspb.Bool(s.now().Before(latest.ExpiresAt.Time)), nil
}

// Both request and response use standard protobuf wrappers. The descriptor
// mirrors approval.proto and preserves any configured unary interceptors.
func approvalHandler(srv any, ctx context.Context, decode func(any) error, intercept grpc.UnaryServerInterceptor) (any, error) {
	request := new(wrapperspb.BytesValue)
	if err := decode(request); err != nil {
		return nil, err
	}
	check := srv.(approvalChecker).Check
	if intercept == nil {
		return check(ctx, request)
	}
	return intercept(ctx, request, &grpc.UnaryServerInfo{Server: srv, FullMethod: checkMethod}, func(ctx context.Context, req any) (any, error) { return check(ctx, req.(*wrapperspb.BytesValue)) })
}

// ServeApprovalChecks deliberately accepts only a private local socket.
// It never exposes the signing key or a signing endpoint to a network.
func (s *Service) ServeApprovalChecks(ctx context.Context, path string) error {
	dir, err := os.Stat(filepath.Dir(path))
	if err != nil || !filepath.IsAbs(path) || !dir.IsDir() || dir.Mode().Perm()&0077 != 0 {
		return errors.New("approval socket needs an absolute path in a private directory")
	}
	listener, err := net.Listen("unix", path)
	if err != nil {
		return err
	}
	defer listener.Close()
	if err = os.Chmod(path, 0600); err != nil {
		return err
	}
	return s.serveChecks(ctx, listener)
}

func (s *Service) serveChecks(ctx context.Context, listener net.Listener) error {
	server := grpc.NewServer(grpc.MaxRecvMsgSize(128), grpc.MaxConcurrentStreams(32))
	server.RegisterService(&grpc.ServiceDesc{
		ServiceName: "multica.approval.v1.Approval", HandlerType: (*approvalChecker)(nil),
		Methods: []grpc.MethodDesc{{MethodName: "Check", Handler: approvalHandler}},
	}, approvalRPC{service: s})
	stop := context.AfterFunc(ctx, server.Stop)
	defer stop()
	err := server.Serve(listener)
	if ctx.Err() != nil {
		return nil
	}
	return err
}
