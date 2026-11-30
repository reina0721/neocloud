package deployment

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func upgradeVersionRedirect(version string) *http.Response {
	return &http.Response{
		StatusCode: http.StatusFound,
		Header:     http.Header{"Location": {"https://github.com/reina0721/neocloud/releases/tag/" + version}},
		Body:       http.NoBody,
	}
}

func TestUpgradeIntentCachesLookupFailuresWithoutBlockingStatus(t *testing.T) {
	const currentVersion = "v0.1.3"
	const nextVersion = "v0.2.0"
	root := t.TempDir()
	control := filepath.Join(root, ".control")
	if err := os.Mkdir(control, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(control, "current"), []byte(currentVersion), 0600); err != nil {
		t.Fatal(err)
	}

	var calls atomic.Int32
	entered, release := make(chan time.Duration, 1), make(chan struct{})
	releases := &Releases{http: &http.Client{Transport: maintenanceSourceTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodHead || r.URL.String() != "https://github.com/reina0721/neocloud/releases/latest" {
			return nil, fmt.Errorf("意外的发布目录请求：%s %s", r.Method, r.URL)
		}
		switch calls.Add(1) {
		case 1:
			deadline, _ := r.Context().Deadline()
			entered <- time.Until(deadline)
			select {
			case <-release:
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
		case 2:
			return upgradeVersionRedirect(currentVersion), nil
		case 3:
			return upgradeVersionRedirect(nextVersion), nil
		}
		return &http.Response{StatusCode: http.StatusBadGateway, Body: http.NoBody}, nil
	})}}
	w, err := newWorker(t.Context(), engine{root: root, releases: releases})
	if err != nil {
		t.Fatal(err)
	}
	lookup := make(chan error, 1)
	go func() { _, err := w.RequestUpgrade(t.Context()); lookup <- err }()
	select {
	case budget := <-entered:
		if budget <= 0 || budget > upgradeLookupTimeout {
			t.Fatalf("release lookup budget %s", budget)
		}
	case err := <-lookup:
		t.Fatalf("request exited before consulting the catalog: %v", err)
	case <-time.After(time.Second):
		t.Fatal("release lookup did not start")
	}
	status := make(chan State, 1)
	go func() { status <- w.Status() }()
	select {
	case state := <-status:
		if state.UpgradeIntent != nil || len(state.Jobs) != 0 {
			t.Fatalf("unexpected state during lookup: %+v", state)
		}
	case <-time.After(time.Second):
		t.Fatal("release lookup blocked worker status")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := w.RequestUpgrade(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled waiter: %v", err)
	}
	close(release)
	if err := <-lookup; err == nil {
		t.Fatal("release lookup failure was hidden")
	}
	if _, err := w.RequestUpgrade(t.Context()); err == nil || calls.Load() != 1 {
		t.Fatalf("second request missed the negative cache: %v, %d lookups", err, calls.Load())
	}
	w.catalog.expiresAt = time.Time{}
	current, err := w.RequestUpgrade(t.Context())
	if err != nil || current != (UpgradeIntent{Expected: currentVersion, Target: currentVersion}) || calls.Load() != 2 {
		t.Fatalf("current version must return no receipt: %+v, %v, %d lookups", current, err, calls.Load())
	}
	w.catalog.expiresAt = time.Time{}
	pending, err := w.RequestUpgrade(t.Context())
	if err != nil || !idPattern.MatchString(pending.ID) || pending.Target != nextVersion {
		t.Fatalf("request upgrade: %+v, %v", pending, err)
	}
	w.catalog.expiresAt = time.Time{}
	again, err := w.RequestUpgrade(t.Context())
	if err != nil || again != pending || calls.Load() != 3 {
		t.Fatalf("live receipt should bypass an expired catalog: %+v, %v, %d lookups", again, err, calls.Load())
	}
}
