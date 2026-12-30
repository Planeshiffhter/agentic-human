// Package taskbridge exposes the board's fenced operations to local gRPC daemons.
// The board remains the authority for every membership, lease and charge.
package taskbridge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

const maxReply = 2 << 20

type bridge struct {
	endpoint string
	client   *http.Client
	permits  chan struct{}
}

func newBridge(origin string) (*bridge, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" || (u.Path != "" && u.Path != "/") || u.ForceQuery ||
		(u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"))) {
		return nil, errors.New("task bridge requires an HTTPS origin or local loopback")
	}
	return &bridge{
		endpoint: u.Scheme + "://" + u.Host + "/api/v2/r11/task-board",
		client:   &http.Client{Timeout: 3500 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		permits:  make(chan struct{}, 32),
	}, nil
}

type command struct {
	Version   int             `json:"schemaVersion"`
	Pool      string          `json:"pool,omitempty"`
	Key       string          `json:"idempotencyKey,omitempty"`
	Operation json.RawMessage `json:"operation,omitempty"`
}

func (b *bridge) turn(ctx context.Context, workspace, token string, raw []byte) ([]byte, error) {
	var cmd command
	decode := json.NewDecoder(bytes.NewReader(raw))
	decode.DisallowUnknownFields()
	if decode.Decode(&cmd) != nil || decode.Decode(new(any)) != io.EOF || cmd.Version != 1 {
		return nil, status.Error(codes.InvalidArgument, "invalid v1 frame")
	}
	target, method := b.endpoint, http.MethodPatch
	if len(cmd.Operation) == 0 {
		if strings.TrimSpace(cmd.Pool) == "" || len(cmd.Pool) > 100 || cmd.Key != "" {
			return nil, status.Error(codes.InvalidArgument, "missing or invalid pool")
		}
		target += "?pool=" + url.QueryEscape(cmd.Pool)
		method = http.MethodGet
	} else if cmd.Pool != "" || cmd.Operation[0] != '{' || len(cmd.Key) > 256 || !safeHeader(cmd.Key) {
		return nil, status.Error(codes.InvalidArgument, "operation requires an idempotency key")
	}
	req, err := http.NewRequestWithContext(ctx, method, target, bytes.NewReader(cmd.Operation))
	if err != nil {
		return nil, status.Error(codes.Internal, "invalid endpoint")
	}
	req.Header.Set("X-Workspace-Id", workspace)
	req.Header.Set("X-Api-Key", token)
	if method == http.MethodPatch {
		req.Header.Set("Idempotency-Key", cmd.Key)
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := b.client.Do(req)
	if err != nil {
		return nil, status.Error(codes.Unavailable, "task board unavailable")
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 200:
	case 401:
		return nil, status.Error(codes.Unauthenticated, "invalid credential")
	case 403:
		return nil, status.Error(codes.PermissionDenied, "workspace access denied")
	case 409:
		return nil, status.Error(codes.Aborted, "lease conflict")
	case 404:
		return nil, status.Error(codes.NotFound, "task missing")
	case 400:
		return nil, status.Error(codes.InvalidArgument, "invalid task command")
	case 429:
		return nil, status.Error(codes.ResourceExhausted, "workspace limit")
	default:
		return nil, status.Error(codes.Unavailable, "task board unavailable")
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxReply+1))
	if err != nil || len(data) > maxReply {
		return nil, status.Error(codes.ResourceExhausted, "invalid reply size")
	}
	type row struct {
		Tenant string `json:"tenantId"`
	}
	var reply struct {
		Tenant  string `json:"tenantId"`
		Item    *row   `json:"item"`
		Items   []row  `json:"items"`
		Feature string `json:"featureId"`
	}
	if json.Unmarshal(data, &reply) != nil || reply.Feature != "R11-F02" ||
		(method == http.MethodGet && (reply.Tenant != workspace || reply.Items == nil || reply.Item != nil)) ||
		(method == http.MethodPatch && (reply.Item == nil || reply.Item.Tenant != workspace || reply.Items != nil)) {
		return nil, status.Error(codes.DataLoss, "unexpected task envelope")
	}
	for _, item := range reply.Items {
		if item.Tenant != workspace {
			return nil, status.Error(codes.DataLoss, "unexpected task scope")
		}
	}
	return data, nil
}

func safeHeader(value string) bool {
	if len(value) == 0 || len(value) > 4096 {
		return false
	}
	for _, c := range value {
		if c < 33 || c > 126 {
			return false
		}
	}
	return true
}

type taskService interface{ exchange(grpc.ServerStream) error }

func (b *bridge) exchange(stream grpc.ServerStream) error {
	ctx := stream.Context()
	md, _ := metadata.FromIncomingContext(ctx)
	workspaces, tokens := md.Get("x-workspace-id"), md.Get("x-api-key")
	if len(workspaces) != 1 || len(tokens) != 1 || uuid.Validate(workspaces[0]) != nil || !safeHeader(tokens[0]) {
		return status.Error(codes.Unauthenticated, "exactly one workspace and credential required")
	}
	for {
		var msg wrapperspb.BytesValue
		if err := stream.RecvMsg(&msg); err != nil {
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		}
		select {
		case b.permits <- struct{}{}:
		default:
			return status.Error(codes.ResourceExhausted, "task bridge at capacity")
		}
		out, err := b.turn(ctx, workspaces[0], tokens[0], msg.Value)
		<-b.permits
		if err != nil {
			return err
		}
		if err := stream.SendMsg(wrapperspb.Bytes(out)); err != nil {
			return err
		}
	}
}

var description = grpc.ServiceDesc{
	ServiceName: "multica.agent.task.v1.TaskBoard",
	HandlerType: (*taskService)(nil),
	Streams: []grpc.StreamDesc{{StreamName: "Exchange", ClientStreams: true, ServerStreams: true,
		Handler: func(srv any, stream grpc.ServerStream) error { return srv.(taskService).exchange(stream) }}},
}

func (b *bridge) serve(ctx context.Context, ln net.Listener) error {
	srv := grpc.NewServer(grpc.MaxRecvMsgSize(16<<10), grpc.MaxSendMsgSize(maxReply+32), grpc.MaxConcurrentStreams(32))
	srv.RegisterService(&description, b)
	stop := context.AfterFunc(ctx, srv.Stop)
	defer stop()
	err := srv.Serve(ln)
	if ctx.Err() != nil {
		return nil
	}
	return err
}

func Serve(ctx context.Context, path, origin string) error {
	b, err := newBridge(origin)
	if err != nil {
		return err
	}
	ln, err := listenPrivate(path)
	if err != nil {
		return err
	}
	defer ln.Close()
	return b.serve(ctx, ln)
}

func listenPrivate(path string) (net.Listener, error) {
	dir, err := os.Lstat(filepath.Dir(path))
	if err != nil || !filepath.IsAbs(path) || !dir.IsDir() || dir.Mode().Perm()&0077 != 0 {
		return nil, errors.New("task socket requires an absolute path in a private directory")
	}
	ln, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		_ = ln.Close()
		return nil, err
	}
	return ln, nil
}
