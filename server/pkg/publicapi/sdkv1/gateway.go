// Package sdkv1 exposes the frozen v1.0 shared resource operations. The
// installation remains responsible for authentication and tenant binding.
package sdkv1

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	api "github.com/multica-ai/multica/server/pkg/publicapi/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

type TaskMessage struct {
	TaskID          string         `json:"task_id"`
	IssueID         string         `json:"issue_id,omitempty"`
	Seq             int64          `json:"seq"`
	Type            string         `json:"type"`
	Tool            string         `json:"tool,omitempty"`
	CallID          string         `json:"call_id,omitempty"`
	Content         string         `json:"content,omitempty"`
	Input           map[string]any `json:"input,omitempty"`
	Output          string         `json:"output,omitempty"`
	OutputTruncated bool           `json:"output_truncated,omitempty"`
	CreatedAt       time.Time      `json:"created_at"`
}
type TaskMessageListResponse struct {
	Messages []TaskMessage `json:"messages"`
}

// Request implements the protobuf MessageV1 interface supported by grpc-go.
// BodyJSON carries OpenAPI JSON, preserving explicit null and 64-bit revisions.
type Request struct {
	Resource string `protobuf:"bytes,1,opt,name=resource,proto3"`
	BodyJSON []byte `protobuf:"bytes,2,opt,name=body_json,json=bodyJson,proto3"`
	IfMatch  string `protobuf:"bytes,3,opt,name=if_match,json=ifMatch,proto3"`
	Since    int64  `protobuf:"varint,4,opt,name=since,proto3"`
	Include  string `protobuf:"bytes,5,opt,name=include,proto3"`
}

func (*Request) ProtoMessage()  {}
func (*Request) String() string { return "sdkv1.Request" }
func (r *Request) Reset()       { *r = Request{} }

type operation struct{ Name, Method, Path, Scope string }

const serviceName = "multica.public.v1.PublicAPI"
const maxResponse = 4 << 20

var resourceID = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
var taskID = regexp.MustCompile("(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

func validate(op operation, r *Request) error {
	if r == nil || !resourceID.MatchString(r.Resource) || len(r.BodyJSON) > 512<<10 || len(r.IfMatch) > 256 || strings.ContainsAny(r.IfMatch, "\r\n") {
		return errors.New("invalid resource request")
	}
	if op.Name != "PatchIssue" && r.IfMatch != "" {
		return errors.New("unexpected revision")
	}
	if op.Name != "ListTaskMessages" && (r.Since != 0 || r.Include != "") {
		return errors.New("unexpected query")
	}
	if op.Name == "ListTaskMessages" && (!taskID.MatchString(r.Resource) || r.Since < 0 || (r.Include != "" && r.Include != "thinking" && r.Include != "thinking=false")) {
		return errors.New("invalid message query")
	}
	if op.Method == "GET" {
		if len(r.BodyJSON) != 0 {
			return errors.New("unexpected request body")
		}
		return nil
	}
	d := json.NewDecoder(bytes.NewReader(r.BodyJSON))
	d.DisallowUnknownFields()
	switch op.Name {
	case "PatchIssue":
		var patch api.PatchIssueRequest
		if err := d.Decode(&patch); err != nil || (patch.Description == nil && patch.Title == nil) || (patch.ExpectedRevision != nil && *patch.ExpectedRevision < 1) {
			return errors.New("invalid issue patch")
		}
	case "CreateIssueComment":
		var comment api.CreateCommentRequest
		if err := d.Decode(&comment); err != nil || strings.TrimSpace(comment.Content) == "" || len([]rune(comment.Content)) > 65536 {
			return errors.New("invalid comment")
		}
	default:
		return errors.New("unknown operation")
	}
	if d.Decode(new(any)) != io.EOF {
		return errors.New("unexpected trailing content")
	}
	return nil
}

// Client can use a caller-authenticated HTTP transport or a gRPC connection.
type Client struct {
	call func(context.Context, string, *Request, any) error
}

func NewGRPC(conn grpc.ClientConnInterface) Client {
	return Client{call: func(ctx context.Context, name string, in *Request, out any) error {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		var response wrapperspb.BytesValue
		if err := conn.Invoke(ctx, "/"+serviceName+"/"+name, in, &response); err != nil {
			return err
		}
		return json.Unmarshal(response.Value, out)
	}}
}

// NewHTTP confines calls to a configured server and disallows credential
// forwarding on redirects. Supply installation authentication via Transport.
func NewHTTP(origin string, transport http.RoundTripper) (Client, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || !(u.Scheme == "https" || u.Scheme == "http" && u.Hostname() == "127.0.0.1") {
		return Client{}, errors.New("invalid public API origin")
	}
	c := &http.Client{Transport: transport, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return Client{call: func(ctx context.Context, name string, in *Request, out any) error {
		for _, op := range operations {
			if op.Name == name {
				if err := validate(op, in); err != nil {
					return err
				}
				req, err := http.NewRequestWithContext(ctx, op.Method, origin+route(op, in), bytes.NewReader(in.BodyJSON))
				if err != nil {
					return err
				}
				if in.IfMatch != "" {
					req.Header.Set("If-Match", in.IfMatch)
				}
				if len(in.BodyJSON) > 0 {
					req.Header.Set("Content-Type", "application/json")
				}
				res, err := c.Do(req)
				if err != nil {
					return err
				}
				defer res.Body.Close()
				if res.StatusCode < 200 || res.StatusCode >= 300 {
					return fmt.Errorf("public API status %d", res.StatusCode)
				}
				data, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
				if err != nil {
					return err
				}
				if len(data) > maxResponse {
					return errors.New("public API response too large")
				}
				return json.Unmarshal(data, out)
			}
		}
		return errors.New("unknown operation")
	}}, nil
}
func route(op operation, r *Request) string {
	path := "/v1" + strings.NewReplacer("{issue_ref}", r.Resource, "{task_id}", r.Resource).Replace(op.Path)
	if op.Name == "ListTaskMessages" {
		params := url.Values{"since": {strconv.FormatInt(r.Since, 10)}}
		if r.Include != "" {
			params.Set("include", r.Include)
		}
		path += "?" + params.Encode()
	}
	return path
}

// Dispatch must enforce the scope and workspace against the caller's session
// and use the existing shared service. No caller-provided URL is accepted.
type Dispatch func(ctx context.Context, scope, method, path, ifMatch string, body json.RawMessage) (json.RawMessage, error)
type handler interface {
	invoke(context.Context, operation, *Request) (*wrapperspb.BytesValue, error)
}
type gateway struct{ dispatch Dispatch }

func (g gateway) invoke(ctx context.Context, op operation, in *Request) (*wrapperspb.BytesValue, error) {
	if err := validate(op, in); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	if g.dispatch == nil {
		return nil, status.Error(codes.PermissionDenied, "unconfigured service")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	b, err := g.dispatch(ctx, op.Scope, op.Method, route(op, in), in.IfMatch, in.BodyJSON)
	if err != nil {
		if _, ok := status.FromError(err); ok {
			return nil, err
		}
		return nil, status.Error(codes.Unavailable, "public API unavailable")
	}
	if ctx.Err() != nil {
		return nil, status.FromContextError(ctx.Err()).Err()
	}
	if len(b) > maxResponse || !json.Valid(b) {
		return nil, status.Error(codes.Internal, "invalid response")
	}
	return wrapperspb.Bytes(b), nil
}

// Register installs unary handlers on a server with the application's
// authentication interceptor. All operations use the same capability ledger.
func Register(server grpc.ServiceRegistrar, dispatch Dispatch) {
	desc := grpc.ServiceDesc{ServiceName: serviceName, HandlerType: (*handler)(nil), Metadata: "public.proto"}
	for _, op := range operations {
		desc.Methods = append(desc.Methods, grpc.MethodDesc{MethodName: op.Name, Handler: func(s any, ctx context.Context, decode func(any) error, intercept grpc.UnaryServerInterceptor) (any, error) {
			var req Request
			if err := decode(&req); err != nil {
				return nil, err
			}
			invoke := func(ctx context.Context, raw any) (any, error) { return s.(handler).invoke(ctx, op, raw.(*Request)) }
			if intercept == nil {
				return invoke(ctx, &req)
			}
			return intercept(ctx, &req, &grpc.UnaryServerInfo{Server: s, FullMethod: "/" + serviceName + "/" + op.Name}, invoke)
		}})
	}
	server.RegisterService(&desc, gateway{dispatch})
}
