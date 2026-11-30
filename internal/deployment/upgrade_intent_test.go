//go:build linux

package deployment

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestUpgradeIntentUnixApproval(t *testing.T) {
	w, root := fixture(t)
	w.engine.releases = &Releases{http: &http.Client{Transport: maintenanceSourceTransport(func(*http.Request) (*http.Response, error) {
		return upgradeMetadata(http.StatusOK, toVersion), nil
	})}}
	socket := filepath.Join(root, "maintenance.sock")
	listener, err := SocketListener(socket)
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: WorkerHandler(w)}
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() { _ = server.Close(); _ = listener.Close(); w.Wait() })
	client := NewClient(socket)
	ctx := t.Context()

	if err := client.call(ctx, http.MethodPost, "/upgrade-intent", map[string]string{"target": "v9.0.0"}, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("request accepted a user-selected target: %v", err)
	}
	intent, err := client.RequestUpgrade(ctx)
	if err != nil || !idPattern.MatchString(intent.ID) || intent.Expected != fromVersion || intent.Target != toVersion ||
		time.Until(intent.ExpiresAt) <= 0 || time.Until(intent.ExpiresAt) > upgradeIntentTTL {
		t.Fatalf("request: %+v, %v", intent, err)
	}
	again, err := client.RequestUpgrade(ctx)
	if err != nil || again != intent {
		t.Fatalf("repeat request = %+v, %v; want %+v", again, err, intent)
	}
	saved, err := NewWorker(ctx, root, w.engine.cfg)
	if err != nil {
		t.Fatal(err)
	}
	state := saved.Status()
	if state.UpgradeIntent == nil || *state.UpgradeIntent != intent || len(state.Jobs) != 0 {
		t.Fatalf("request was not persisted as intent only: %+v", state)
	}
	if _, err := os.Stat(filepath.Join(root, "calls")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a request invoked the deployment engine: %v", err)
	}

	if _, err := client.ApproveUpgrade(ctx, RandomID(), "owner"); !errors.Is(err, ErrUpgradeIntentNotFound) {
		t.Fatalf("unknown request: %v", err)
	}
	if _, err := client.ApproveUpgrade(ctx, intent.ID, "recovery"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("recovery actor authorized a request: %v", err)
	}
	if _, err := client.Submit(ctx, Request{ID: intent.ID, Expected: fromVersion, Target: toVersion, Action: "upgrade", Actor: "owner"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("ordinary submission used the request ID: %v", err)
	}
	job, err := client.ApproveUpgrade(ctx, intent.ID, "owner")
	if err != nil || job.ID != intent.ID || !job.PublicUpgrade || job.Target != toVersion {
		t.Fatalf("approval: %+v, %v", job, err)
	}
	w.Wait()
	state, err = client.Status(ctx)
	if err != nil || state.UpgradeIntent != nil || state.Current != toVersion || len(state.Jobs) != 1 || state.Jobs[0].Phase != "succeeded" {
		t.Fatalf("approved result: %+v, %v", state, err)
	}
	job, err = client.ApproveUpgrade(ctx, intent.ID, "owner")
	if err != nil || job.ID != intent.ID || job.Phase != "succeeded" {
		t.Fatalf("exact repeat approval: %+v, %v", job, err)
	}
	if _, err := client.ApproveUpgrade(ctx, intent.ID, "different-owner"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("approval replay by another actor: %v", err)
	}
}

func TestUpgradeIntentRejectsStaleReceipt(t *testing.T) {
	for _, test := range []struct {
		name   string
		modify func(*State)
		want   error
	}{
		{"expired", func(s *State) { s.UpgradeIntent.ExpiresAt = time.Now().Add(-time.Minute) }, ErrStale},
		{"current changed", func(s *State) { s.Current = toVersion }, ErrStale},
		{"recovery required", func(s *State) { s.Recovery = true }, ErrRecovery},
	} {
		t.Run(test.name, func(t *testing.T) {
			w, _ := fixture(t)
			intent := UpgradeIntent{ID: RandomID(), Expected: fromVersion, Target: toVersion, ExpiresAt: time.Now().Add(time.Minute)}
			if err := w.change(func(s *State) { s.UpgradeIntent = &intent; test.modify(s) }); err != nil {
				t.Fatal(err)
			}
			if _, err := w.ApproveUpgrade(intent.ID, "owner"); !errors.Is(err, test.want) {
				t.Fatalf("approval error = %v, want %v", err, test.want)
			}
			if len(w.Status().Jobs) != 0 {
				t.Fatal("unapproved receipt queued a job")
			}
		})
	}
}
