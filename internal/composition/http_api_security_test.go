package composition

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	authmodel "github.com/reina0721/neocloud/internal/module/auth/model"
	"github.com/reina0721/neocloud/internal/module/console"
	iamhttp "github.com/reina0721/neocloud/internal/module/iam/binding/http"
	iamservice "github.com/reina0721/neocloud/internal/module/iam/service"
	"github.com/reina0721/neocloud/internal/transport/http"
	"github.com/reina0721/neocloud/internal/transport/http/humabinding"
	"github.com/reina0721/neocloud/pkg/execution"
	"github.com/reina0721/neocloud/pkg/logger"
)

// stubOperationAuthorizer 是可编程 operation authorizer。
type stubOperationAuthorizer struct {
	err error
}

func (stub stubOperationAuthorizer) EnforceOperation(context.Context, authmodel.Principal, string) error {
	return stub.err
}

// stubRequestAuthenticator 是可编程 transport 认证来源。
type stubRequestAuthenticator struct {
	err   error
	calls int
}

func (stub *stubRequestAuthenticator) AuthenticateRequest(request *http.Request) (*http.Request, error) {
	stub.calls++
	return request, stub.err
}

var errInternalGateFailure = errors.New("database refresh failed")

type testSessionResolver func(context.Context, string) (iamservice.Session, error)

func (resolve testSessionResolver) Resolve(ctx context.Context, id string) (iamservice.Session, error) {
	return resolve(ctx, id)
}

func TestSessionAuthenticationFailureResponses(t *testing.T) {
	for _, item := range []struct {
		name                    string
		resolveErr              error
		withCookie              bool
		status                  int
		consoleCode, nativeCode string
	}{
		{name: "missing cookie", status: http.StatusUnauthorized, consoleCode: "unauthenticated", nativeCode: "unauthenticated"},
		{name: "invalid session", withCookie: true, resolveErr: fmt.Errorf("resolve: %w", iamservice.ErrSessionInvalid), status: http.StatusUnauthorized, consoleCode: "unauthenticated", nativeCode: "unauthenticated"},
		{name: "unauthenticated", withCookie: true, resolveErr: authmodel.ErrUnauthenticated, status: http.StatusUnauthorized, consoleCode: "unauthenticated", nativeCode: "unauthenticated"},
		{name: "database failure", withCookie: true, resolveErr: errInternalGateFailure, status: http.StatusInternalServerError, consoleCode: "unavailable", nativeCode: "internal_server_error"},
		{name: "canceled", withCookie: true, resolveErr: fmt.Errorf("resolve: %w", context.Canceled), status: http.StatusRequestTimeout, consoleCode: "request_canceled", nativeCode: "request_canceled"},
		{name: "deadline", withCookie: true, resolveErr: fmt.Errorf("resolve: %w", context.DeadlineExceeded), status: http.StatusGatewayTimeout, consoleCode: "request_timeout", nativeCode: "request_timeout"},
	} {
		t.Run(item.name, func(t *testing.T) {
			session, err := newIAMSessionAuthAdapter(testSessionResolver(func(context.Context, string) (iamservice.Session, error) {
				if !item.withCookie {
					t.Fatal("缺少 Cookie 的请求调用了会话解析")
				}
				return iamservice.Session{}, item.resolveErr
			}), iamservice.SessionCookieName)
			if err != nil {
				t.Fatal(err)
			}
			gate, err := newOperationGate(stubOperationAuthorizer{}, &stubRequestAuthenticator{}, session)
			if err != nil {
				t.Fatal(err)
			}
			native, err := httptransport.NewRouteBinding(gate, iamhttp.HumaRegistration(&iamhttp.Handler{}))
			if err != nil {
				t.Fatal(err)
			}
			projection, err := console.New(console.Dependencies{
				Runtime: func() console.RuntimeMetadata { return console.RuntimeMetadata{} },
				IAM:     consoleIAMPort{}, Database: struct{ console.Access }{}, Logger: logger.Noop(),
				Executor: struct{ execution.OperationExecutor }{}, Todos: consoleTodoPort{}, Navigation: consoleNavigationPort{},
				CookieName: iamservice.SessionCookieName, Native: httptransport.IsolatedRoutes(native),
				Authenticate: consoleAuthenticate(session.AuthenticateRequest),
			})
			if err != nil {
				t.Fatal(err)
			}
			for _, route := range []struct {
				path, code string
				handler    http.Handler
			}{
				{console.Prefix + "/auth/session", item.consoleCode, projection},
				{"/api/v1/iam/session", item.nativeCode, native},
			} {
				request := httptest.NewRequest(http.MethodGet, route.path, nil)
				if item.withCookie {
					request.AddCookie(&http.Cookie{Name: iamservice.SessionCookieName, Value: "session-fixture"})
				}
				response := httptest.NewRecorder()
				route.handler.ServeHTTP(response, request)
				if response.Code != item.status {
					t.Fatalf("%s: HTTP %d, want %d: %s", route.path, response.Code, item.status, response.Body)
				}
				var body struct {
					Code  string `json:"code"`
					Error struct {
						Code string `json:"code"`
					} `json:"error"`
				}
				if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				code := body.Code
				if route.handler == projection {
					code = body.Error.Code
				}
				if code != route.code || strings.Contains(response.Body.String(), errInternalGateFailure.Error()) {
					t.Fatalf("%s: unexpected public error: %s", route.path, response.Body)
				}
			}
		})
	}
}

// TestOperationGateMapsAuthorizationErrors 验证 401/403 与内部错误映射，
// 与 transport writeGateError 的 HTTP 状态码契约一致。
func TestOperationGateMapsAuthorizationErrors(t *testing.T) {
	cases := []struct {
		name string
		auth error
		want error
	}{
		{name: "unauthenticated maps to 401", auth: authmodel.ErrUnauthenticated, want: httptransport.ErrUnauthenticated},
		{name: "permission denied maps to 403", auth: authmodel.ErrPermissionDenied, want: httptransport.ErrPermissionDenied},
		{name: "internal error preserved", auth: errInternalGateFailure, want: errInternalGateFailure},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gate, err := newOperationGate(stubOperationAuthorizer{err: tc.auth}, &stubRequestAuthenticator{}, &stubRequestAuthenticator{})
			if err != nil {
				t.Fatal(err)
			}
			err = gate.Enforce(t.Context(), "any.operation")
			if !errors.Is(err, tc.want) {
				t.Fatalf("Enforce() error = %v, want %v", err, tc.want)
			}
		})
	}
}

// TestOperationGateRoutesSecuritySchemes 验证未知/缺失 security scheme
// 一律 fail closed，不落到默认认证来源。
func TestOperationGateRoutesSecuritySchemes(t *testing.T) {
	source := &stubRequestAuthenticator{err: authmodel.ErrUnauthenticated}
	gate, err := newOperationGate(stubOperationAuthorizer{}, source, source)
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodGet, "http://example.test/api/v1/ping", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := gate.Authenticate(request, "unknown.security"); !errors.Is(err, httptransport.ErrUnauthenticated) {
		t.Fatalf("unknown scheme error = %v", err)
	}
	authenticated, err := gate.Authenticate(request, humabinding.SecurityNone)
	if err != nil || authenticated == nil {
		t.Fatalf("public scheme = %v, %v", authenticated, err)
	}
	if source.calls != 0 {
		t.Fatal("public scheme must not consult an authenticator")
	}
	source.err = nil
	authenticated, err = gate.Authenticate(request, humabinding.SecurityBearer)
	if err != nil || source.calls != 1 || authenticated == nil {
		t.Fatalf("bearer scheme error = %v, calls = %d", err, source.calls)
	}
}
