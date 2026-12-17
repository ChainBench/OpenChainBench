package atomicfile_test

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/ChainBench/OpenChainBench/harnesses/kit/atomicfile"
)

func TestWrite_ReplacesContent(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "history.json")
	if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := atomicfile.Write(path, []byte("new"), 0o640); err != nil {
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
	if info.Mode().Perm() != 0o640 {
		t.Errorf("perm = %v, want 0640", info.Mode().Perm())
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

func TestWrite_OpenReaderKeepsWholeFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "history.json")
	if err := atomicfile.Write(path, []byte("old content"), 0o644); err != nil {
		t.Fatal(err)
	}
	reader, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = reader.Close() }()

	if err := atomicfile.Write(path, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "old content" {
		t.Errorf("open reader read %q, want the whole previous file", got)
	}
}

func TestWrite_ConcurrentWritersNeverExposePartialFile(t *testing.T) {
	const writers, writes, size = 8, 20, 64 << 10
	path := filepath.Join(t.TempDir(), "history.json")
	if err := atomicfile.Write(path, bytes.Repeat([]byte{'a'}, size), 0o644); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errs := make(chan error, writers*writes)
	for w := range writers {
		body := bytes.Repeat([]byte{byte('b' + w)}, size)
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range writes {
				if err := atomicfile.Write(path, body, 0o644); err != nil {
					errs <- err
				}
			}
		}()
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()

	for reads := 0; ; reads++ {
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %d: %v", reads, err)
		}
		if len(got) != size || bytes.Count(got, got[:1]) != size {
			t.Fatalf("read %d: %d bytes, not one writer's whole body", reads, len(got))
		}
		select {
		case <-done:
			close(errs)
			for err := range errs {
				t.Errorf("write: %v", err)
			}
			return
		default:
		}
	}
}

func TestWrite_RemovesStaleTempsOnly(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "history.json")
	stale := filepath.Join(dir, "history.json.123.tmp")
	inFlight := filepath.Join(dir, "history.json.456.tmp")
	sibling := filepath.Join(dir, "history.json.gz.789.tmp")
	for _, p := range []string{stale, inFlight, sibling} {
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-2 * time.Hour)
	for _, p := range []string{stale, sibling} {
		if err := os.Chtimes(p, old, old); err != nil {
			t.Fatal(err)
		}
	}

	if err := atomicfile.Write(path, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(stale); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("stale temp still there: %v", err)
	}
	for _, p := range []string{inFlight, sibling} {
		if _, err := os.Stat(p); err != nil {
			t.Errorf("%s removed: %v", filepath.Base(p), err)
		}
	}
}

func TestWriteWith_FailedFillKeepsTarget(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "day.json.gz")
	if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	cut := errors.New("stream cut")

	err := atomicfile.WriteWith(path, 0o644, func(w io.Writer) error {
		if _, err := w.Write([]byte("partial")); err != nil {
			return err
		}
		return cut
	})

	if !errors.Is(err, cut) {
		t.Fatalf("err = %v, want the fill error", err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "old" {
		t.Errorf("content = %q, want %q", got, "old")
	}
	assertOnlyEntry(t, dir, "day.json.gz")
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
