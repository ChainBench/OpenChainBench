package app_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/app"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/health"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/publish"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/rpc"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/store"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

const fixture = "../gains/testdata/arbitrum_receipts.json"

var (
	firstDay = utcday.MustParse("2025-08-04")
	genesis  = firstDay.Start().Add(-time.Hour)
	diamond  = common.HexToAddress("0xd1a")
)

type harness struct {
	t       *testing.T
	dir     string
	chains  []chain.Chain
	fakes   map[snapshot.ChainSlug]*fakeChain
	history string
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	h := &harness{t: t, dir: t.TempDir(), fakes: map[snapshot.ChainSlug]*fakeChain{}}
	h.history = filepath.Join(h.dir, "history.json")
	for _, slug := range []snapshot.ChainSlug{snapshot.ChainSlugArbitrum, snapshot.ChainSlugBase} {
		fake, url := newFakeChain(t, genesis, diamond)
		h.fakes[slug] = fake
		h.chains = append(h.chains, chain.Chain{
			Slug: slug, Name: string(slug), ID: 1, RPCURL: url, Diamond: diamond,
			FirstDay: firstDay, LogWindow: 1_000,
		})
	}
	return h
}

func (h *harness) setHead(t time.Time) {
	for _, f := range h.fakes {
		f.setHead(t)
	}
}

func (h *harness) sweep(now time.Time) snapshot.History {
	h.t.Helper()
	ctx := context.Background()
	st, err := store.Open(filepath.Join(h.dir, "state.json"))
	if err != nil {
		h.t.Fatal(err)
	}
	sources := map[snapshot.ChainSlug]app.Source{}
	for _, c := range h.chains {
		client, err := rpc.Dial(ctx, c.RPCURL, c.LogWindow)
		if err != nil {
			h.t.Fatal(err)
		}
		h.t.Cleanup(client.Close)
		sources[c.Slug] = client
	}
	metrics := health.NewMetrics(prometheus.NewRegistry(), []snapshot.ChainSlug{"arbitrum", "base"})
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	a := app.New(
		h.chains,
		sources,
		st,
		publish.NewPublisher(h.history),
		metrics,
		logger,
		func() time.Time { return now },
	)
	if err := a.Sweep(ctx); err != nil {
		h.t.Fatal(err)
	}
	return h.read()
}

func (h *harness) read() snapshot.History {
	h.t.Helper()
	b, err := os.ReadFile(h.history)
	if err != nil {
		h.t.Fatal(err)
	}
	var out snapshot.History
	if err := json.Unmarshal(b, &out); err != nil {
		h.t.Fatal(err)
	}
	return out
}

func arbitrumDay(t *testing.T, hist snapshot.History, day utcday.Day) snapshot.ChainDay {
	t.Helper()
	for _, d := range hist.ChainDays {
		if d.Day == day.String() && d.Chain == snapshot.ChainSlugArbitrum {
			return d
		}
	}
	t.Fatalf("no arbitrum row for %s", day)
	return snapshot.ChainDay{}
}

func TestSweep_PublishesClosedDays(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	arb.addFixtureLogs(t, fixture, arb.blockAt(firstDay.Start().Add(5*time.Hour)))
	now := firstDay.AddDays(2).Start().Add(3 * time.Hour)
	h.setHead(now)

	hist := h.sweep(now)

	if hist.CompleteThrough != firstDay.Next().String() {
		t.Fatalf("completeThrough = %s, want %s", hist.CompleteThrough, firstDay.Next())
	}
	got := arbitrumDay(t, hist, firstDay)
	if want := fixtureVolumeCents(t, fixture); int64(got.VolumeCents) != want {
		t.Errorf("volume = %d cents, want %d", got.VolumeCents, want)
	}
	if got.Actions != 8 || got.Traders == 0 || got.GovFeeCents == 0 ||
		got.OiLongCents+got.OiShortCents == 0 {
		t.Errorf("row = %+v", got)
	}
	if next := arbitrumDay(t, hist, firstDay.Next()); next.OiLongCents != got.OiLongCents {
		t.Errorf(
			"open interest not carried to a quiet day: %d then %d",
			got.OiLongCents,
			next.OiLongCents,
		)
	}
	if hist.TotalDays[0].NewTraders != got.Traders {
		t.Errorf("total new traders = %d, want %d", hist.TotalDays[0].NewTraders, got.Traders)
	}
}

func TestSweep_FailedDayHoldsBackEveryChainUntilRescanned(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	arb.addFixtureLogs(t, fixture, arb.blockAt(firstDay.Start().Add(5*time.Hour)))
	poisoned := arb.blockAt(firstDay.Next().Start().Add(4 * time.Hour))
	arb.setPoison(poisoned, true)
	now := firstDay.AddDays(2).Start().Add(3 * time.Hour)
	h.setHead(now)

	first := h.sweep(now)
	firstBody, _ := json.Marshal(arbitrumDay(t, first, firstDay))

	if first.CompleteThrough != firstDay.String() {
		t.Fatalf(
			"completeThrough = %s with a failed day on arbitrum, want %s",
			first.CompleteThrough,
			firstDay,
		)
	}
	arb.setPoison(poisoned, false)

	second := h.sweep(now)

	if second.CompleteThrough != firstDay.Next().String() {
		t.Fatalf(
			"completeThrough after rescan = %s, want %s",
			second.CompleteThrough,
			firstDay.Next(),
		)
	}
	secondBody, _ := json.Marshal(arbitrumDay(t, second, firstDay))
	if !bytes.Equal(firstBody, secondBody) {
		t.Errorf("frozen day changed on rescan:\n%s\n%s", firstBody, secondBody)
	}
}
