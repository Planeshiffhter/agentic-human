package sdkv1

import (
	"context"
	"encoding/json"
	"errors"
	api "github.com/multica-ai/multica/server/pkg/publicapi/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const issueJSON = `{"id":"a","workspace_id":"team","title":"saved","revision":9007199254740993,"extra":"new"}`
const task = "7482ec81-27ff-4c66-b929-4584b62cfa03"

func fake(ctx context.Context, scope, method, path, ifMatch string, body json.RawMessage) (json.RawMessage, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	switch {
	case method == "GET" && path == "/v1/issues/MUL-1" && scope == "issues:read":
		return []byte(issueJSON), nil
	case method == "PATCH" && path == "/v1/issues/MUL-1" && scope == "issues:write" && ifMatch == "v1" && strings.Contains(string(body), "saved"):
		return []byte(issueJSON), nil
	case method == "GET" && path == "/v1/issues/MUL-1/comments" && scope == "comments:read":
		return []byte(`{"comments":[{"id":"c"}]}`), nil
	case method == "POST" && path == "/v1/issues/MUL-1/comments" && scope == "comments:write":
		return []byte(`{"id":"c"}`), nil
	case method == "GET" && path == "/v1/tasks/"+task+"/messages?include=thinking%3Dfalse&since=9" && scope == "tasks:read":
		return []byte(`{"messages":[{"seq":10}]}`), nil
	default:
		return nil, status.Error(codes.PermissionDenied, "scope mismatch")
	}
}
func TestGRPC(t *testing.T) {
	listener := bufconn.Listen(1 << 20)
	var calls atomic.Int64
	server := grpc.NewServer(grpc.UnaryInterceptor(func(ctx context.Context, req any, info *grpc.UnaryServerInfo, next grpc.UnaryHandler) (any, error) {
		tenant := metadata.ValueFromIncomingContext(ctx, "x-workspace-id")
		if len(tenant) != 1 || tenant[0] != "team" {
			return nil, status.Error(codes.PermissionDenied, "workspace required")
		}
		calls.Add(1)
		return next(ctx, req)
	}))
	Register(server, fake)
	go func() { _ = server.Serve(listener) }()
	defer server.Stop()
	conn, err := grpc.NewClient("passthrough:///fixture", grpc.WithTransportCredentials(insecure.NewCredentials()), grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return listener.DialContext(ctx) }))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	c := NewGRPC(conn)
	if _, err = c.GetIssue(t.Context(), "MUL-1"); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("workspace: %v", err)
	}
	ctx := metadata.AppendToOutgoingContext(t.Context(), "x-workspace-id", "team")
	got, err := c.GetIssue(ctx, "MUL-1")
	if err != nil || got.ID != "a" || got.Revision != 9007199254740993 {
		t.Fatal(got, err)
	}
	title := "saved"
	if _, err = c.PatchIssue(ctx, "MUL-1", api.PatchIssueRequest{Title: &title}, "v1"); err != nil {
		t.Fatal(err)
	}
	comments, err := c.ListIssueComments(ctx, "MUL-1")
	if err != nil || len(comments.Comments) != 1 {
		t.Fatal(comments, err)
	}
	comment, err := c.CreateIssueComment(ctx, "MUL-1", api.CreateCommentRequest{Content: "ok"})
	if err != nil || comment.ID != "c" {
		t.Fatal(comment, err)
	}
	messages, err := c.ListTaskMessages(ctx, task, 9, "thinking=false")
	if err != nil || len(messages.Messages) != 1 || messages.Messages[0].Seq != 10 {
		t.Fatal(messages, err)
	}
	if calls.Load() != 5 {
		t.Fatal(calls.Load())
	}
	if _, err = c.GetIssue(ctx, "../other"); status.Code(err) != codes.InvalidArgument {
		t.Fatal(err)
	}
	if _, err = c.PatchIssue(ctx, "MUL-1", api.PatchIssueRequest{}, ""); status.Code(err) != codes.InvalidArgument {
		t.Fatal(err)
	}
	if _, err = c.ListTaskMessages(ctx, task, -1, ""); status.Code(err) != codes.InvalidArgument {
		t.Fatal(err)
	}
	if _, err = c.CreateIssueComment(ctx, "MUL-1", api.CreateCommentRequest{}); status.Code(err) != codes.InvalidArgument {
		t.Fatal(err)
	}
}

func TestHTTPAndPreviousWireClient(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/issues/redirect" {
			http.Redirect(w, r, "/v1/issues/MUL-1", http.StatusFound)
			return
		}
		data, err := fake(r.Context(), "issues:read", r.Method, r.URL.RequestURI(), "", nil)
		if err != nil {
			http.Error(w, "forbidden", 403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(data)
	}))
	defer srv.Close()
	client, err := NewHTTP(srv.URL, srv.Client().Transport)
	if err != nil {
		t.Fatal(err)
	}
	got, err := client.GetIssue(t.Context(), "MUL-1")
	if err != nil || got.Title != "saved" {
		t.Fatal(got, err)
	}
	for _, id := range []string{"../team", "redirect", "other"} {
		if _, err := client.GetIssue(t.Context(), id); err == nil {
			t.Fatal(id)
		}
	}
	if _, err := NewHTTP("http://invalid.test", nil); err == nil {
		t.Fatal("plain HTTP")
	}
	// A captured v1 reader ignores newly added response properties.
	legacyResp, err := srv.Client().Get(srv.URL + "/v1/issues/MUL-1")
	if err != nil {
		t.Fatal(err)
	}
	defer legacyResp.Body.Close()
	var legacy struct {
		ID    string `json:"id"`
		Title string `json:"title"`
	}
	if err := json.NewDecoder(legacyResp.Body).Decode(&legacy); err != nil || legacy.Title != got.Title || legacy.ID != got.ID {
		t.Fatal(legacy, err)
	}
}
func TestGatewayFailures(t *testing.T) {
	op := operations[0]
	for _, tc := range []struct {
		data string
		err  error
		code codes.Code
	}{
		{"", errors.New("private"), codes.Unavailable}, {"bad", nil, codes.Internal},
	} {
		g := gateway{dispatch: func(context.Context, string, string, string, string, json.RawMessage) (json.RawMessage, error) {
			return []byte(tc.data), tc.err
		}}
		if _, err := g.invoke(t.Context(), op, &Request{Resource: "MUL-1"}); status.Code(err) != tc.code {
			t.Fatal(err)
		}
	}
	g := gateway{}
	if _, err := g.invoke(t.Context(), op, &Request{Resource: "MUL-1"}); status.Code(err) != codes.PermissionDenied {
		t.Fatal(err)
	}
	ctx, cancel := context.WithDeadline(t.Context(), time.Now().Add(-time.Second))
	defer cancel()
	if _, err := (gateway{dispatch: fake}).invoke(ctx, op, &Request{Resource: "MUL-1"}); err == nil {
		t.Fatal("expired request")
	}
}
