package deployment

import (
	"net/http"
	"testing"
)

func TestLatestVersionRequiresCanonicalOfficialRedirect(t *testing.T) {
	const stable = releaseOrigin + "/releases/tag/v1.2.3"
	for _, tc := range []struct {
		name     string
		status   int
		location []string
		want     string
	}{
		{"stable", http.StatusFound, []string{stable}, "v1.2.3"},
		{"foreign host", http.StatusFound, []string{"https://example.test/reina0721/neocloud/releases/tag/v1.2.3"}, ""},
		{"prerelease", http.StatusFound, []string{stable + "-rc.1"}, ""},
		{"extra query", http.StatusFound, []string{stable + "?download=1"}, ""},
		{"ambiguous", http.StatusFound, []string{stable, releaseOrigin + "/releases/tag/v2.0.0"}, ""},
		{"rate limited", http.StatusTooManyRequests, nil, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			releases := &Releases{http: &http.Client{Transport: maintenanceSourceTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != http.MethodHead || r.URL.String() != releaseOrigin+"/releases/latest" {
					t.Fatalf("unexpected release request %s %s", r.Method, r.URL)
				}
				return &http.Response{Request: r, StatusCode: tc.status, Header: http.Header{"Location": tc.location}, Body: http.NoBody}, nil
			})}}
			got, err := releases.LatestVersion(t.Context())
			if got != tc.want || (err != nil) != (tc.want == "") || calls != 1 {
				t.Fatalf("tag %q, error %v, requests %d", got, err, calls)
			}
		})
	}
}
