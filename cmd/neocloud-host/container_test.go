package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestContainerBuildRequiresReadyMatchingApplicationAndWeb(t *testing.T) {
	const backend = `{"version":"v1.2.3","commit":"paired"}`
	for _, test := range []struct {
		name        string
		ready       int
		webBuild    string
		contentType string
		wantError   string
	}{
		{"ready", 200, "paired", "text/html; charset=utf-8", ""},
		{"not ready", 503, "paired", "text/html", "/readyz"},
		{"unpaired", 200, "different", "text/html", "提交不一致"},
		{"missing login", 200, "paired", "application/json", "未返回 HTML"},
	} {
		t.Run(test.name, func(t *testing.T) {
			handler := http.NewServeMux()
			handler.HandleFunc("GET /readyz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(test.ready) })
			handler.HandleFunc("GET /build", func(w http.ResponseWriter, _ *http.Request) { _, _ = fmt.Fprint(w, backend) })
			handler.HandleFunc("GET /api/host/v1/web-build", func(w http.ResponseWriter, _ *http.Request) {
				_, _ = fmt.Fprintf(w, `{"buildId":%q}`, test.webBuild)
			})
			handler.HandleFunc("HEAD /login", func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", test.contentType)
			})
			server := httptest.NewServer(handler)
			defer server.Close()
			data, err := probeContainerBuild(t.Context(), server.Client(), server.URL, server.URL, true)
			if test.wantError != "" {
				if err == nil || !strings.Contains(err.Error(), test.wantError) || data != nil {
					t.Fatalf("want error %q and no output, got %q, %v", test.wantError, data, err)
				}
				return
			}
			if err != nil || string(data) != backend {
				t.Fatalf("want build JSON, got %q, %v", data, err)
			}
		})
	}
}
