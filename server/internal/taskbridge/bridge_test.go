package taskbridge

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

const workspace = "4210384f-c921-4ced-a394-c6b63c9aa1cb"
const page = `{"schemaVersion":1,"pool":"qa&size=5"}`
const claim = `{"schemaVersion":1,"idempotencyKey":"claim-1","operation":{"action":"claim","workerId":"agent-1"}}`

func open(t *testing.T, b *bridge, headers ...string) grpc.ClientStream {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = b.serve(ctx, ln) }()
	client, err := grpc.NewClient("passthrough:///"+ln.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	clientCtx := metadata.NewOutgoingContext(ctx, metadata.Pairs(headers...))
	stream, err := client.NewStream(clientCtx, &description.Streams[0], "/"+description.ServiceName+"/Exchange")
	if err != nil {
		t.Fatal(err)
	}
	return stream
}

func exchange(t *testing.T, s grpc.ClientStream, body string, expected codes.Code) string {
	t.Helper()
	if err := s.SendMsg(wrapperspb.Bytes([]byte(body))); err != nil && err != io.EOF {
		t.Fatal(err)
	}
	var reply wrapperspb.BytesValue
	err := s.RecvMsg(&reply)
	if status.Code(err) != expected {
		t.Fatalf("exchange: got %v, want %v", err, expected)
	}
	return string(reply.Value)
}

func TestBoundedStream(t *testing.T) {
	var calls atomic.Int32
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-workspace-id") != workspace || r.Header.Get("x-api-key") != "credential" || r.URL.Path != "/api/v2/r11/task-board" {
			t.Error("wrong scope")
		}
		n := calls.Add(1)
		if n == 1 {
			if r.Method != "GET" || r.URL.Query().Get("pool") != "qa&size=5" || len(r.URL.Query()) != 1 {
				t.Error("pool was not isolated")
			}
			_, _ = io.WriteString(w, `{"featureId":"R11-F02","tenantId":"`+workspace+`","items":[]}`)
		} else if n <= 3 {
			body, _ := io.ReadAll(r.Body)
			if r.Method != "PATCH" || r.Header.Get("idempotency-key") != "claim-1" || string(body) != `{"action":"claim","workerId":"agent-1"}` {
				t.Error("changed operation")
			}
			_, _ = io.WriteString(w, `{"featureId":"R11-F02","item":{"tenantId":"`+workspace+`"}}`)
		} else {
			w.WriteHeader(409)
		}
	}))
	defer origin.Close()
	b, err := newBridge(origin.URL)
	if err != nil {
		t.Fatal(err)
	}
	auth := []string{"x-api-key", "credential", "x-workspace-id", workspace}
	exchange(t, open(t, b), page, codes.Unauthenticated)
	exchange(t, open(t, b, append(auth, "x-workspace-id", workspace)...), page, codes.Unauthenticated)
	for _, raw := range []string{`{"schemaVersion":2,"pool":"p"}`, `{"schemaVersion":1,"url":"http://example.test"}`, page + page, `{"schemaVersion":1,"operation":{}}`} {
		exchange(t, open(t, b, auth...), raw, codes.InvalidArgument)
	}
	if calls.Load() != 0 {
		t.Fatal("invalid call reached board")
	}
	stream := open(t, b, auth...)
	if !json.Valid([]byte(exchange(t, stream, page, codes.OK))) {
		t.Fatal("missing response")
	}
	first := exchange(t, stream, claim, codes.OK)
	if again := exchange(t, stream, claim, codes.OK); again != first {
		t.Fatal("replay changed result")
	}
	exchange(t, stream, claim, codes.Aborted)
	if calls.Load() != 4 {
		t.Fatal("unexpected retries")
	}
}

func TestBoundaries(t *testing.T) {
	for _, bad := range []string{"http://outside.test", "https://user@example.test", "https://host/path", "https://host?url=x"} {
		if _, err := newBridge(bad); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	for _, tc := range []struct {
		code int
		body string
		want codes.Code
	}{
		{400, "", codes.InvalidArgument}, {404, "", codes.NotFound},
		{200, `{"featureId":"R11-F02","items":[]}`, codes.DataLoss},
		{200, "broken", codes.DataLoss},
		{401, "", codes.Unauthenticated}, {403, "", codes.PermissionDenied}, {429, "", codes.ResourceExhausted},
		{200, `{"tenantId":"` + workspace + `","featureId":"R11-F02","items":[{"tenantId":"another"}]}`, codes.DataLoss},
		{200, strings.Repeat("x", maxReply+1), codes.ResourceExhausted}, {302, "", codes.Unavailable},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Location", "/elsewhere")
			w.WriteHeader(tc.code)
			_, _ = io.WriteString(w, tc.body)
		}))
		b, err := newBridge(srv.URL)
		if err != nil {
			t.Fatal(err)
		}
		_, err = b.turn(context.Background(), workspace, "credential", []byte(page))
		srv.Close()
		if status.Code(err) != tc.want {
			t.Fatal(tc.code, err)
		}
	}
	b, _ := newBridge("https://example.invalid")
	b.permits = make(chan struct{})
	exchange(t, open(t, b, "x-api-key", "credential", "x-workspace-id", workspace), page, codes.ResourceExhausted)
}

func TestStreamShutdownAndRejectedCredentials(t *testing.T) {
	b, err := newBridge("https://example.invalid")
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{"", "has spaces", strings.Repeat("a", 4097)} {
		exchange(t, open(t, b, "x-api-key", token, "x-workspace-id", workspace), page, codes.Unauthenticated)
	}
	stream := open(t, b, "x-api-key", "valid", "x-workspace-id", workspace)
	if err := stream.CloseSend(); err != nil {
		t.Fatal(err)
	}
	if err := stream.RecvMsg(new(wrapperspb.BytesValue)); err != io.EOF {
		t.Fatalf("expected clean half-close, got %v", err)
	}
}

func TestRejectUnsafeStartupAndUnavailableBoard(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	for _, origin := range []string{"http://outside.test", "https://example.invalid"} {
		if err := Serve(ctx, "relative.sock", origin); err == nil {
			t.Fatal("accepted unsafe configuration")
		}
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", "/other")
		w.WriteHeader(http.StatusTemporaryRedirect)
	}))
	defer srv.Close()
	b, err := newBridge(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = b.turn(ctx, workspace, "api", []byte(claim)); status.Code(err) != codes.Unavailable {
		t.Fatalf("followed redirect: %v", err)
	}
	for _, frame := range []string{`{"schemaVersion":1,"pool":" "}`, `{"schemaVersion":1,"pool":"abc","idempotencyKey":"extra"}`, `{"schemaVersion":1,"operation":{},"idempotencyKey":"a b"}`} {
		if _, err = b.turn(ctx, workspace, "api", []byte(frame)); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("invalid request: %v", err)
		}
	}
	cancel()
	if _, err = b.turn(ctx, workspace, "api", []byte(page)); status.Code(err) != codes.Unavailable {
		t.Fatalf("cancelled request: %v", err)
	}
}
