//go:build sdkcompat

package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	v1 "github.com/multica-ai/multica/server/pkg/publicapi/v1"
)

// Run the previous plugin SDK and the generated client against the same
// installation, handlers and migrated database. No token enters Node.
func TestSDKv1PluginCompatibility(t *testing.T) {
	id := installPluginForAction(t, []string{"issues:read", "issues:write", "comments:read", "comments:write"})
	token, err := testHandler.PluginService.IssueInstallToken(t.Context(), parseUUID(id))
	if err != nil {
		t.Fatal(err)
	}
	issue := createTestIssue(t, "SDK release smoke", "todo", "none")
	r := chi.NewRouter()
	r.Route(v1.BasePath, func(r chi.Router) {
		r.Get(v1.PathIssue, testHandler.GetPluginIssue)
		r.Patch(v1.PathIssue, testHandler.PatchPluginIssue)
		r.Get(v1.PathIssueComments, testHandler.ListPluginComments)
		r.Post(v1.PathIssueComments, testHandler.CreatePluginComment)
	})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		req.Header.Set("Authorization", "Bearer "+token)
		r.ServeHTTP(w, req)
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 40*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "--import", "tsx", "server/internal/handler/testdata/sdk-compat.ts", server.URL, issue)
	cmd.Dir = "../../.."
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("client compatibility: %v\n%s", err, out)
	}
}
