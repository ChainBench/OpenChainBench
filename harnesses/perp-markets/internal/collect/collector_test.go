package collect

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math"
	"slices"
	"strings"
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

type hangingSource struct{ scriptedSource }

func (*hangingSource) Markets(ctx context.Context) ([]snapshot.Market, error) {
	<-ctx.Done()
	return nil, ctx.Err()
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
		Sources: sources,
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
	c := newTestCollector(clk, &failures, Reference(src))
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
		snap, _ := c.Snapshot()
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
	snap, _ := c.Snapshot()
	if v := snap.Venues[0]; v.Stale || v.LastError != nil {
		t.Fatalf("after recovery: %+v, want fresh with no error", v)
	}
}

func TestSnapshot_NeverFetched(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{name: "binance", err: errors.New("dial tcp: connection refused")}
	c := newTestCollector(clk, &failures, Reference(src))

	c.Poll(context.Background(), src)

	snap, _ := c.Snapshot()
	v := snap.Venues[0]
	if !v.Stale || v.AsOf != nil || v.LastError == nil ||
		*v.LastError != snapshot.FetchErrorCodeUnreachable {
		t.Fatalf("venue = %+v, want stale, no asOf, unreachable", v)
	}
	if snap.Markets == nil || len(snap.Markets) != 0 {
		t.Fatalf("markets = %#v, want an empty list, not null", snap.Markets)
	}
}

func TestPoll_Shutdown(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{name: "hyperliquid", err: context.Canceled}
	c := newTestCollector(clk, &failures, Reference(src))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	c.Poll(ctx, src)

	snap, _ := c.Snapshot()
	if len(failures) != 0 || snap.Venues[0].LastError != nil {
		t.Fatalf("failures = %v, want none recorded on shutdown", failures)
	}
}

func TestSnapshot_UnreferencedVenue(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	bybit := &scriptedSource{name: "bybit", markets: []snapshot.Market{
		{Venue: "bybit", Symbol: "BTC", MarkUsd: 1},
		{Venue: "bybit", Symbol: "PEPE", MarkUsd: 1},
	}}
	okx := &scriptedSource{
		name:    "okx",
		markets: []snapshot.Market{{Venue: "okx", Symbol: "BTC", MarkUsd: 1}},
	}
	lighter := &scriptedSource{name: "lighter", markets: []snapshot.Market{
		{Venue: "lighter", Symbol: "BTC", MarkUsd: 1},
		{Venue: "lighter", Symbol: "PEPE", MarkUsd: 1},
		{Venue: "lighter", Symbol: "TSLA", MarkUsd: 1},
	}}
	c := newTestCollector(clk, &failures, Reference(bybit), Reference(okx), lighter)
	ctx := context.Background()

	c.Poll(ctx, lighter)
	if got, filtered := lighterRows(c); got != "" || filtered != 3 {
		t.Fatalf("before any reference read: lighter = %q, %d filtered, want none and 3",
			got, filtered)
	}

	c.Poll(ctx, bybit)
	c.Poll(ctx, okx)
	if got, filtered := lighterRows(c); got != "BTC,PEPE" || filtered != 1 {
		t.Fatalf("lighter = %s, %d filtered, want BTC,PEPE and TSLA filtered", got, filtered)
	}

	bybit.markets, bybit.err = nil, codeErr(snapshot.FetchErrorCodeTimeout)
	clk.advance(11 * time.Minute)
	c.Poll(ctx, bybit)
	c.Poll(ctx, okx)
	c.Poll(ctx, lighter)
	if got, _ := lighterRows(c); got != "BTC" {
		t.Fatalf("lighter = %s, want BTC only once bybit's rows are past the drop window", got)
	}
}

func TestSnapshot_TickerCollision(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	bybit := &scriptedSource{name: "bybit", markets: []snapshot.Market{
		{Venue: "bybit", Symbol: "BB", MarkUsd: 0.0039},
		{Venue: "bybit", Symbol: "BTC", MarkUsd: 90_100},
	}}
	okx := &scriptedSource{name: "okx", markets: []snapshot.Market{
		{Venue: "okx", Symbol: "BB", MarkUsd: 0.0040},
		{Venue: "okx", Symbol: "BTC", MarkUsd: 90_000},
	}}
	lighter := &scriptedSource{name: "lighter", markets: []snapshot.Market{
		{Venue: "lighter", Symbol: "BB", MarkUsd: 10.56},
		{Venue: "lighter", Symbol: "BTC", MarkUsd: 90_050},
	}}
	c := newTestCollector(clk, &failures, Reference(bybit), Reference(okx), lighter)

	c.PollAll(context.Background())

	if got, filtered := lighterRows(c); got != "BTC" || filtered != 1 {
		t.Fatalf("lighter = %s, %d filtered, want BTC and the BB stock filtered", got, filtered)
	}
}

func lighterRows(c *Collector) (string, int) {
	snap, filtered := c.Snapshot()
	var symbols []string
	for _, m := range snap.Markets {
		if m.Venue == "lighter" {
			symbols = append(symbols, m.Symbol)
		}
	}
	return strings.Join(symbols, ","), filtered["lighter"]
}

func TestPoll_EmptyBoard(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &scriptedSource{
		name:    "bybit",
		markets: []snapshot.Market{{Venue: "bybit", Symbol: "BTC", MarkUsd: 1}},
	}
	c := newTestCollector(clk, &failures, Reference(src))
	c.Poll(context.Background(), src)

	src.markets = []snapshot.Market{}
	clk.advance(time.Minute)
	c.Poll(context.Background(), src)

	snap, _ := c.Snapshot()
	v := snap.Venues[0]
	if len(snap.Markets) != 1 || v.LastError == nil ||
		*v.LastError != snapshot.FetchErrorCodeDecode {
		t.Fatalf("markets=%d venue=%+v, want the last row kept with decode", len(snap.Markets), v)
	}
	if len(failures) != 1 || failures[0] != snapshot.FetchErrorCodeDecode {
		t.Fatalf("failures = %v, want one decode", failures)
	}
}

func TestPoll_HungVenue(t *testing.T) {
	t.Parallel()
	clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
	var failures []snapshot.FetchErrorCode
	src := &hangingSource{scriptedSource{name: "hyperliquid"}}
	c := newTestCollector(clk, &failures, src)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	c.Poll(ctx, src)

	want := []snapshot.FetchErrorCode{snapshot.FetchErrorCodeTimeout}
	if !slices.Equal(failures, want) {
		t.Fatalf("failures = %v, want %v from the fetch timeout", failures, want)
	}
}

func TestPoll_UnencodableRow(t *testing.T) {
	t.Parallel()
	overflow := math.Inf(1)
	pastYear9999 := time.Date(58906, 1, 1, 0, 0, 0, 0, time.UTC)
	cases := map[string]snapshot.Market{
		"overflowing open interest": {
			Venue: "bad", Symbol: "BTC", MarkUsd: 1, OpenInterestUsd: &overflow,
		},
		"funding time past year 9999": {
			Venue: "bad", Symbol: "BTC", MarkUsd: 1,
			Funding: &snapshot.Funding{
				Rate: 0.0001, IntervalHours: 8, NextFundingAt: &pastYear9999,
			},
		},
	}
	for name, row := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			clk := &clock{now: time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)}
			var failures []snapshot.FetchErrorCode
			bad := &scriptedSource{name: "bad", markets: []snapshot.Market{row}}
			good := &scriptedSource{
				name:    "good",
				markets: []snapshot.Market{{Venue: "good", Symbol: "ETH", MarkUsd: 1}},
			}
			c := newTestCollector(clk, &failures, Reference(bad), Reference(good))

			c.PollAll(context.Background())

			snap, _ := c.Snapshot()
			if _, err := json.Marshal(snap); err != nil {
				t.Fatalf("snapshot does not encode: %v", err)
			}
			if len(snap.Markets) != 1 || snap.Markets[0].Venue != "good" {
				t.Fatalf("markets = %+v, want the good venue's row alone", snap.Markets)
			}
			v := snap.Venues[0]
			if v.LastError == nil || *v.LastError != snapshot.FetchErrorCodeDecode {
				t.Fatalf("bad venue = %+v, want decode", v)
			}
		})
	}
}
