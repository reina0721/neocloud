package deployment

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"runtime"
)

type releasePreflight struct {
	Version          string   `json:"version"`
	Prerelease       bool     `json:"prerelease"`
	ReleaseURL       string   `json:"releaseUrl"`
	ArchiveName      string   `json:"archiveName"`
	ArchiveSizeBytes *int64   `json:"archiveSizeBytes"`
	Missing          []string `json:"missing"`
}

// ServeReleasePreflight reads public attachment metadata after the Console owner check.
func (s *Releases) ServeReleasePreflight(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	query, err := url.ParseQuery(r.URL.RawQuery)
	tags := query["version"]
	var preflight releasePreflight
	status, code := http.StatusUnprocessableEntity, "validation"
	if err == nil && len(query) == 1 && len(tags) == 1 && versionPattern.MatchString(tags[0]) {
		preflight, status, code = s.readReleasePreflight(r.Context(), tags[0])
	}
	if r.Context().Err() != nil {
		return
	}
	w.WriteHeader(status)
	if code != "" {
		_ = json.NewEncoder(w).Encode(map[string]map[string]string{"error": {"code": code}})
		return
	}
	_ = json.NewEncoder(w).Encode(preflight)
}

func (s *Releases) readReleasePreflight(ctx context.Context, tag string) (releasePreflight, int, string) {
	archive, err := nativeAssetNameFor(tag, runtime.GOOS, runtime.GOARCH, NativeFull)
	if err != nil {
		return releasePreflight{}, http.StatusUnprocessableEntity, "unsupported-platform"
	}
	value, status, code := s.readCatalogMetadata(ctx, tag)
	if code != "" {
		return releasePreflight{}, status, code
	}
	if value.Tag != tag {
		return releasePreflight{}, http.StatusBadGateway, "upstream"
	}
	if *value.Draft || value.PublishedAt.IsZero() {
		return releasePreflight{}, http.StatusNotFound, "no-release"
	}
	result := releasePreflight{
		Version: tag, Prerelease: *value.Prerelease, ReleaseURL: releaseOrigin + "/releases/tag/" + url.PathEscape(tag),
		ArchiveName: archive, Missing: []string{},
	}
	for _, expected := range []struct {
		name  string
		limit int64
	}{
		{archive, nativePackageLimitFor(NativeFull)},
		{offlineChecksums, offlineSmallFile},
		{offlineBundle, offlineSmallFile},
	} {
		size, matches := int64(0), 0
		for _, asset := range value.Assets {
			if asset.Name == expected.name {
				matches++
				if asset.State == "uploaded" {
					size = asset.Size
				}
			}
		}
		if matches != 1 || size <= 0 || size > expected.limit {
			result.Missing = append(result.Missing, expected.name)
		} else if expected.name == archive {
			result.ArchiveSizeBytes = &size
		}
	}
	return result, http.StatusOK, ""
}
