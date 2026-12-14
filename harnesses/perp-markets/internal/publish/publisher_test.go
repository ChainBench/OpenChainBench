package publish

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func snapshotAt(hour int) snapshot.Snapshot {
	return snapshot.Snapshot{
		Version:     1,
		GeneratedAt: time.Date(2026, 12, 8, hour, 0, 0, 0, time.UTC),
		Venues:      []snapshot.VenueStatus{},
		Markets:     []snapshot.Market{},
	}
}

func served(t *testing.T, p *Publisher) string {
	t.Helper()
	rec := httptest.NewRecorder()
	p.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/snapshot", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("/v1/snapshot = %d, want 200", rec.Code)
	}
	return rec.Body.String()
}

func TestPublish_FailedWriteKeepsServedSnapshot(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "public")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	p := NewPublisher(filepath.Join(dir, "snapshot.json"))
	if err := p.Publish(snapshotAt(10)); err != nil {
		t.Fatal(err)
	}
	before := served(t, p)
	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}

	if err := p.Publish(snapshotAt(11)); err == nil {
		t.Fatal("Publish succeeded, want the write error")
	}

	if after := served(t, p); after != before {
		t.Fatalf("/v1/snapshot = %s, want the last written %s", after, before)
	}
}

func TestPublish_ReaderKeepsWholeFile(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "snapshot.json")
	p := NewPublisher(path)
	if err := p.Publish(snapshotAt(10)); err != nil {
		t.Fatal(err)
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	reader, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = reader.Close() }()

	if err := p.Publish(snapshotAt(11)); err != nil {
		t.Fatal(err)
	}

	got, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Fatalf("open reader read %s, want the whole previous file %s", got, want)
	}
}
