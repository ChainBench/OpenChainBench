package collect

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

type scriptedSource struct {
	name    string
	markets []snapshot.Market
	err     error
}

func (s *scriptedSource) Name() string { return s.name }

func (*scriptedSource) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

func (s *scriptedSource) Markets(context.Context) ([]snapshot.Market, error) {
	return s.markets, s.err
}

type codeErr snapshot.FetchErrorCode

func (e codeErr) Error() string { return string(e) }

func (e codeErr) FetchCode() snapshot.FetchErrorCode { return snapshot.FetchErrorCode(e) }

type clock struct{ now time.Time }

func (c *clock) advance(d time.Duration) { c.now = c.now.Add(d) }

func newTestCollector(
	clk *clock,
	failures *[]snapshot.FetchErrorCode,
	sources ...Source,
) *Collector {
	return New(Config{
		Sources:         sources,
		CryptoReference: map[string]bool{"bybit": true, "binance": true, "hyperliquid": true},
		Policy: Policy{
			FetchTimeout: time.Second,
			StaleAfter:   3 * time.Minute,
			DropAfter:    10 * time.Minute,
		},
		Now:    func() time.Time { return clk.now },
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		OnFailure: func(_ string, code snapshot.FetchErrorCode) {
			*failures = append(*failures, code)
		},
	})
}

func TestVenueLifecycle(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{
		name:    "bybit",
		markets: []snapshot.Market{{Venue: "bybit", Symbol: "BTC", MarkUsd: 1}},
	}
	c := newTestCollector(clk, &failures, src)
	ctx := context.Background()
	fetchedAt := clk.now

	c.Poll(ctx, src)
	src.markets, src.err = nil, codeErr(snapshot.FetchErrorCodeRateLimited)

	steps := []struct {
		name        string
		advance     time.Duration
		wantMarkets int
		wantStale   bool
		wantErr     bool
	}{
		{"failure keeps last rows while fresh", time.Minute, 1, false, true},
		{"past stale window the rows stay, flagged", 3 * time.Minute, 1, true, true},
		{"past drop window the rows go", 7 * time.Minute, 0, true, true},
	}
	for _, s := range steps {
		clk.advance(s.advance)
		c.Poll(ctx, src)
		snap := c.Snapshot()
		v := snap.Venues[0]
		if len(snap.Markets) != s.wantMarkets || v.Stale != s.wantStale ||
			(v.LastError != nil) != s.wantErr {
			t.Fatalf(
				"%s: markets=%d stale=%v lastError=%v",
				s.name,
				len(snap.Markets),
				v.Stale,
				v.LastError,
			)
		}
		if v.AsOf == nil || !v.AsOf.Equal(fetchedAt) {
			t.Fatalf("%s: asOf=%v, want the last successful fetch %v", s.name, v.AsOf, fetchedAt)
		}
	}
	if len(failures) != 3 || failures[0] != snapshot.FetchErrorCodeRateLimited {
		t.Fatalf("failures = %v, want three rate_limited", failures)
	}

	src.markets, src.err = []snapshot.Market{{Venue: "bybit", Symbol: "ETH", MarkUsd: 1}}, nil
	c.Poll(ctx, src)
	v := c.Snapshot().Venues[0]
	if v.Stale || v.LastError != nil {
		t.Fatalf("after recovery: %+v, want fresh with no error", v)
	}
}

func TestNeverFetchedVenueIsListedWithoutRows(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{name: "binance", err: errors.New("dial tcp: connection refused")}
	c := newTestCollector(clk, &failures, src)

	c.Poll(context.Background(), src)

	snap := c.Snapshot()
	v := snap.Venues[0]
	if !v.Stale || v.AsOf != nil || v.LastError == nil ||
		*v.LastError != snapshot.FetchErrorCodeUnreachable {
		t.Fatalf("venue = %+v, want stale, no asOf, unreachable", v)
	}
	if snap.Markets == nil || len(snap.Markets) != 0 {
		t.Fatalf("markets = %#v, want an empty list, not null", snap.Markets)
	}
}

func TestShutdownIsNotAFailure(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{name: "hyperliquid", err: context.Canceled}
	c := newTestCollector(clk, &failures, src)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	c.Poll(ctx, src)

	if len(failures) != 0 || c.Snapshot().Venues[0].LastError != nil {
		t.Fatalf("failures = %v, want none recorded on shutdown", failures)
	}
}

func TestUnclassifiedVenueKeepsKnownCryptoOnly(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	reference := &scriptedSource{
		name:    "bybit",
		markets: []snapshot.Market{{Venue: "bybit", Symbol: "BTC", MarkUsd: 1}},
	}
	unflagged := &scriptedSource{name: "lighter", markets: []snapshot.Market{
		{Venue: "lighter", Symbol: "BTC", MarkUsd: 1},
		{Venue: "lighter", Symbol: "TSLA", MarkUsd: 1},
	}}
	c := newTestCollector(clk, &failures, reference, unflagged)
	ctx := context.Background()

	c.Poll(ctx, unflagged)
	if n := len(c.Snapshot().Markets); n != 0 {
		t.Fatalf("before any reference read: %d markets, want none", n)
	}

	c.Poll(ctx, reference)
	reference.markets, reference.err = nil, codeErr(snapshot.FetchErrorCodeTimeout)
	clk.advance(11 * time.Minute)
	c.Poll(ctx, reference)
	c.Poll(ctx, unflagged)

	got := c.Snapshot().Markets
	if len(got) != 1 || got[0].Venue != "lighter" || got[0].Symbol != "BTC" {
		t.Fatalf("markets = %+v, want lighter BTC only, kept after the reference went down", got)
	}
}

func TestPoll_EmptyBoard(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{
		name:    "bybit",
		markets: []snapshot.Market{{Venue: "bybit", Symbol: "BTC", MarkUsd: 1}},
	}
	c := newTestCollector(clk, &failures, src)
	c.Poll(context.Background(), src)

	src.markets = []snapshot.Market{}
	clk.advance(time.Minute)
	c.Poll(context.Background(), src)

	snap := c.Snapshot()
	v := snap.Venues[0]
	if len(snap.Markets) != 1 || v.LastError == nil ||
		*v.LastError != snapshot.FetchErrorCodeDecode {
		t.Fatalf("markets=%d venue=%+v, want the last row kept with decode", len(snap.Markets), v)
	}
	if len(failures) != 1 || failures[0] != snapshot.FetchErrorCodeDecode {
		t.Fatalf("failures = %v, want one decode", failures)
	}
}
