package connectedapps

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/protobuf/types/known/wrapperspb"

	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func TestRejectPublicApprovalSocket(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix permissions")
	}
	dir := t.TempDir()
	if err := os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := new(Service).ServeApprovalChecks(ctx, filepath.Join(dir, "public.sock")); err == nil {
		t.Fatal("accepted a public directory")
	}
}

func checkSocket(t *testing.T, ctx context.Context, svc *Service, r db.AppActionRequest, sig []byte) func(bool) {
	t.Helper()
	// Use an ephemeral loopback listener for the test so the full RPC runs
	// on builders that do not support Unix sockets. Production is socket-only.
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(ctx)
	exited := make(chan error, 1)
	go func() { exited <- svc.serveChecks(ctx, listener) }()
	t.Cleanup(func() {
		stop()
		if err := <-exited; err != nil {
			t.Error(err)
		}
		listener.Close()
	})
	dial := func() *grpc.ClientConn {
		conn, err := grpc.NewClient("passthrough:///"+listener.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
		if err != nil {
			t.Fatal(err)
		}
		return conn
	}
	client := dial()
	t.Cleanup(func() { client.Close() })
	proof := append(append(append([]byte{}, r.WorkspaceID.Bytes[:]...), r.ID.Bytes[:]...), sig...)
	call := func(conn *grpc.ClientConn, packet []byte, want bool) {
		t.Helper()
		result := new(wrapperspb.BoolValue)
		callCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		if err := conn.Invoke(callCtx, checkMethod, wrapperspb.Bytes(packet), result, grpc.WaitForReady(true)); err != nil {
			t.Fatal(err)
		}
		if result.Value != want {
			t.Fatalf("check returned %t, want %t", result.Value, want)
		}
	}
	call(client, proof, true)
	for _, offset := range []int{0, 17, 33} {
		bad := slices.Clone(proof)
		bad[offset] ^= 1
		call(client, bad, false)
	}
	// Measure fresh gRPC transports and connection reuse separately. No grant
	// result is cached: a previous success must never outlive revocation.
	for _, fresh := range []bool{true, false} {
		samples := make([]time.Duration, 300)
		for i := range samples {
			begin := time.Now()
			c := client
			if fresh {
				c = dial()
			}
			call(c, proof, true)
			samples[i] = time.Since(begin)
			if fresh {
				c.Close()
			}
		}
		slices.Sort(samples)
		t.Logf("approval check fresh_transport=%t p99=%s n=%d", fresh, samples[(len(samples)*99+99)/100-1], len(samples))
	}
	return func(want bool) { call(client, proof, want) }
}
