package httpbinding

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/reina0721/neocloud/internal/module/iam/service"
	"github.com/reina0721/neocloud/pkg/httpx"
)

func TestNativeSessionPreservesCSRFStorageErrors(t *testing.T) {
	iam, resource := testService(t)
	defer resource.Close()
	handler, err := NewHandler(iam, nil, httpx.CookiePolicy{})
	if err != nil {
		t.Fatal(err)
	}
	session, err := iam.Setup(t.Context(), "setup-secret", "owner", "Owner", "123456789012345")
	if err != nil {
		t.Fatal(err)
	}
	router := humaRouter(handler)
	const path = "http://example.test/api/v1/iam/session"
	assertProblem := func(response *httptest.ResponseRecorder, status int, code string) {
		t.Helper()
		var problem httpx.Problem
		if err := json.Unmarshal(response.Body.Bytes(), &problem); err != nil || response.Code != status || problem.Code != code {
			t.Fatalf("HTTP %d, want %d %s: %s", response.Code, status, code, response.Body)
		}
		if status == http.StatusInternalServerError && problem.Detail != "" {
			t.Fatalf("native session response exposed error detail: %q", problem.Detail)
		}
	}
	missing := service.Session{ID: "missing-session"}
	assertProblem(serve(router, http.MethodGet, path, nil, &missing), http.StatusUnauthorized, "unauthenticated")

	assertProblem(serve(router, http.MethodGet, path, nil, &session, func(request *http.Request) {
		ctx, cancel := context.WithCancel(request.Context())
		cancel()
		*request = *request.WithContext(ctx)
	}), http.StatusRequestTimeout, "request_canceled")

	if err := resource.Close(); err != nil {
		t.Fatal(err)
	}
	assertProblem(serve(router, http.MethodGet, path, nil, &session), http.StatusInternalServerError, "internal_server_error")
}
