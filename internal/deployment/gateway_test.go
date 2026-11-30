package deployment

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGatewayHeadReportsConnectionWithoutAuthorizingWrites(t *testing.T) {
	cfg := Config{
		Project: "neocloud-12345678abcd", Listen: "0.0.0.0:4180",
		Upstream: "127.0.0.1:44173", Origin: "https://drive.test:4180", TrustedProxy: "192.0.2.10",
	}
	gateway, err := NewGateway(cfg, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, remote, address string
		proto                 []string
		want                  string
	}{
		{"public HTTP", "192.0.2.11:6789", "http://drive.test:4180", nil, "restricted"},
		{"configured proxy", "192.0.2.10:6789", "http://drive.test:4180", []string{"https"}, "allowed"},
		{"untrusted proxy", "192.0.2.11:6789", "http://drive.test:4180", []string{"https"}, "restricted"},
		{"mismatched authority", "192.0.2.10:6789", "http://drive.test", []string{"https"}, "restricted"},
		{"duplicate scheme", "192.0.2.10:6789", "http://drive.test:4180", []string{"https", "https"}, "restricted"},
		{"local loopback", "127.0.0.1:6789", "http://127.0.0.1:4180", nil, "allowed"},
		{"remote peer with loopback Host", "192.0.2.11:6789", "http://127.0.0.1:4180", nil, "restricted"},
		{"direct TLS", "192.0.2.11:6789", "https://drive.test:4180", nil, "allowed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodHead, tc.address+MaintenancePath, nil)
			req.RemoteAddr = tc.remote
			for _, proto := range tc.proto {
				req.Header.Add("X-Forwarded-Proto", proto)
			}
			head := httptest.NewRecorder()
			gateway.ServeHTTP(head, req)
			if head.Code != http.StatusOK || head.Header().Get("X-NeoCloud-Maintenance") != "1" ||
				head.Header().Get("X-NeoCloud-Maintenance-Connection") != tc.want ||
				head.Header().Get("Cache-Control") != "no-store" || head.Header().Get("Set-Cookie") != "" ||
				head.Body.Len() != 0 {
				t.Fatalf("unexpected HEAD response %d %v", head.Code, head.Header())
			}

			req.Method = http.MethodPost
			post := httptest.NewRecorder()
			gateway.ServeHTTP(post, req)
			if post.Code != http.StatusForbidden {
				t.Fatalf("unauthenticated POST status %d", post.Code)
			}
		})
	}
}
