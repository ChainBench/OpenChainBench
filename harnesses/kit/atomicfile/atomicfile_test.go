package atomicfile_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/ChainBench/OpenChainBench/harnesses/kit/atomicfile"
)

func TestWrite_ReplacesContent(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "history.json")
	if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := atomicfile.Write(path, []byte("new"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "new" {
		t.Errorf("content = %q, want %q", got, "new")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o644 {
		t.Errorf("perm = %v, want 0644", info.Mode().Perm())
	}
	assertOnlyEntry(t, dir, "history.json")
}

func TestWrite_FailedRenameKeepsTarget(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "history.json")
	if err := os.Mkdir(target, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "keep"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := atomicfile.Write(target, []byte("new"), 0o644); err == nil {
		t.Fatal("write over a non-empty directory succeeded")
	}

	if _, err := os.Stat(filepath.Join(target, "keep")); err != nil {
		t.Errorf("target changed: %v", err)
	}
	assertOnlyEntry(t, dir, "history.json")
}

func assertOnlyEntry(t *testing.T, dir, name string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != name {
		names := make([]string, 0, len(entries))
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Errorf("entries = %v, want only %s", names, name)
	}
}
