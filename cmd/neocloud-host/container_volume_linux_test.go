//go:build linux

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestContainerVolumeOnlyInitializesEmptyDirectory(t *testing.T) {
	root := t.TempDir()
	uid, gid := os.Geteuid(), os.Getegid()
	owner := strings.Repeat("a", 64)
	if err := os.Chmod(root, 0755); err != nil {
		t.Fatal(err)
	}
	if err := checkContainerVolume(root, false, "", uid, gid); err == nil {
		t.Fatal("validation accepted an unprotected directory")
	}
	if err := checkContainerVolume(root, true, owner, uid, gid); err != nil {
		t.Fatal(err)
	}
	if err := checkContainerVolume(root, false, owner, uid, gid); err != nil {
		t.Fatal(err)
	}
	marker, err := os.ReadFile(filepath.Join(root, containerVolumeMarker))
	if err != nil || string(marker) != owner {
		t.Fatalf("legacy marker content mismatch: %q, %v", marker, err)
	}
	if err := checkContainerVolume(root, true, strings.Repeat("b", 64), uid, gid); err == nil {
		t.Fatal("initialization overwrote another instance's marker")
	}
	if err := checkContainerVolume(root, true, owner, uid, gid); err != nil {
		t.Fatalf("initialization should accept its own existing marker: %v", err)
	}
	other := t.TempDir()
	if err := os.Chmod(other, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(other, "app.db"), []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := checkContainerVolume(other, true, owner, uid, gid); err == nil {
		t.Fatal("initialization accepted an existing unclaimed directory")
	}
	info, err := os.Stat(other)
	if err != nil || info.Mode().Perm() != 0755 {
		t.Fatalf("failed initialization changed directory permissions: %v, %v", info, err)
	}
	link := filepath.Join(t.TempDir(), "volume-link")
	if err := os.Symlink(root, link); err != nil {
		t.Fatal(err)
	}
	if err := checkContainerVolume(link, false, owner, uid, gid); err == nil {
		t.Fatal("validation accepted a directory symlink")
	}
}
