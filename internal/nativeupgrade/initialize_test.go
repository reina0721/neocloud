package nativeupgrade

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestInitializeFullRefusesCommittedInstance(t *testing.T) {
	root := t.TempDir()
	directory := filepath.Join(root, controlDirectory)
	if err := ensurePrivateDirectory(directory); err != nil {
		t.Fatal(err)
	}
	store, _, err := openJournal(t.Context(), filepath.Join(directory, "state.db"))
	if err != nil {
		t.Fatal(err)
	}
	state := State{Current: "v1.0.0", Profile: fullProfile}
	if err := store.save(t.Context(), state); err != nil {
		_ = store.db.Close()
		t.Fatal(err)
	}
	if err := store.db.Close(); err != nil {
		t.Fatal(err)
	}
	_, err = InitializeFull(t.Context(), root, Bootstrap{Version: "v1.1.0", ReleaseDirectory: "missing-assets", TrustDirectory: "missing-trust"})
	if err == nil || !strings.Contains(err.Error(), "实例已由宿主托管") {
		t.Fatalf("initialization must reject committed state before touching release assets: %v", err)
	}
}
