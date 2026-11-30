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
	check := func(path string, initialize bool, owner string) error {
		directory, err := os.OpenFile(path, containerVolumeOpenFlags, 0)
		if err != nil {
			return err
		}
		defer directory.Close()
		return checkContainerVolume(directory, initialize, owner, uid, gid)
	}
	if err := os.Chmod(root, 0755); err != nil {
		t.Fatal(err)
	}
	if err := check(root, false, ""); err == nil {
		t.Fatal("validation accepted an unprotected directory")
	}
	if err := check(root, true, owner); err != nil {
		t.Fatal(err)
	}
	if err := check(root, false, owner); err != nil {
		t.Fatal(err)
	}
	marker, err := os.ReadFile(filepath.Join(root, containerVolumeMarker))
	if err != nil || string(marker) != owner {
		t.Fatalf("legacy marker content mismatch: %q, %v", marker, err)
	}
	if err := check(root, true, strings.Repeat("b", 64)); err == nil {
		t.Fatal("initialization overwrote another instance's marker")
	}
	if err := check(root, true, owner); err != nil {
		t.Fatalf("initialization should accept its own existing marker: %v", err)
	}
	other := t.TempDir()
	if err := os.Chmod(other, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(other, "app.db"), []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := check(other, true, owner); err == nil {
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
	if err := check(link, false, owner); err == nil {
		t.Fatal("validation accepted a directory symlink")
	}
}
