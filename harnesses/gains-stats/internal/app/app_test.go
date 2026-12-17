package app_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log/slog"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/google/go-cmp/cmp"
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

var update = flag.Bool("update", false, "rewrite the golden history")

const (
	goldenPath          = "../../testdata/history.golden.json"
	fixture             = "../gains/testdata/arbitrum_receipts.json"
	marketExecutedTopic = "0xbdc1265da95238ea4c775f66ac8fe748af83982c4b356ac4d0c28a0f512c0a8b"
)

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
	h.sweepOnly(now)
	return h.read()
}

func (h *harness) sweepOnly(now time.Time) {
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
	now := firstDay.Next().Next().Start().Add(3 * time.Hour)
	h.setHead(now)

	hist := h.sweep(now)

	if hist.CompleteThrough != firstDay.Next().String() {
		t.Fatalf("completeThrough = %s, want %s", hist.CompleteThrough, firstDay.Next())
	}
	got := arbitrumDay(t, hist, firstDay)
	got.NewTraders = 0
	if diff := cmp.Diff(fixtureDay(firstDay), got); diff != "" {
		t.Errorf("fixture day (-want +got):\n%s", diff)
	}
	quiet := snapshot.ChainDay{
		Day:          firstDay.Next().String(),
		Chain:        snapshot.ChainSlugArbitrum,
		OiLongCents:  got.OiLongCents,
		OiShortCents: got.OiShortCents,
	}
	if diff := cmp.Diff(quiet, arbitrumDay(t, hist, firstDay.Next())); diff != "" {
		t.Errorf("quiet day (-want +got):\n%s", diff)
	}
	if hist.TotalDays[0].NewTraders != got.Traders {
		t.Errorf("total new traders = %d, want %d", hist.TotalDays[0].NewTraders, got.Traders)
	}
	h.matchGolden()
}

func (h *harness) matchGolden() {
	h.t.Helper()
	raw, err := os.ReadFile(h.history)
	if err != nil {
		h.t.Fatal(err)
	}
	var indented bytes.Buffer
	if err := json.Indent(&indented, raw, "", "  "); err != nil {
		h.t.Fatal(err)
	}
	indented.WriteByte('\n')
	if *update {
		if err := os.WriteFile(goldenPath, indented.Bytes(), 0o644); err != nil {
			h.t.Fatal(err)
		}
	}
	golden, err := os.ReadFile(goldenPath)
	if err != nil {
		h.t.Fatal(err)
	}
	if !bytes.Equal(golden, indented.Bytes()) {
		h.t.Fatalf("history differs from %s; rerun with -update and review the diff", goldenPath)
	}
}

func fixtureDay(day utcday.Day) snapshot.ChainDay {
	return snapshot.ChainDay{
		Day:                 day.String(),
		Chain:               snapshot.ChainSlugArbitrum,
		VolumeCents:         11_314_775,
		TradingFeeCents:     1_484,
		LiquidationFeeCents: 694,
		GovFeeCents:         1_851,
		VaultFeeCents:       327,
		HoldingFeeCents:     114,
		Actions:             8,
		Traders:             7,
		OiLongCents:         18_068_035,
		OiShortCents:        16_991_244,
	}
}

func TestSweep_RenamedEventHoldsTheDay(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	arb.addFixtureLogsExcept(t, fixture, arb.blockAt(firstDay.Start().Add(5*time.Hour)),
		func(lg map[string]any) bool {
			topics, _ := lg["topics"].([]any)
			return topics[0] == marketExecutedTopic
		})
	now := firstDay.Next().Start().Add(3 * time.Hour)
	h.setHead(now)

	h.sweepOnly(now)

	if _, err := os.Stat(h.history); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("history published with an inconsistent day: stat err = %v", err)
	}
}

func TestSweep_SeedsOpenInterestBeforeV10(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	oldUnits := func(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(1e10)) }
	arb.setOiBeforeV10(3, 7, oldUnits(500), new(big.Int))
	arb.setOiBeforeV10(3, 8, oldUnits(40), oldUnits(10))
	arb.addOiBeforeV10Log(arb.blockAt(firstDay.Next().Start().Add(time.Hour)),
		oiSlot{3, 8}, true, oldUnits(60), oldUnits(40), oldUnits(10))
	now := firstDay.Next().Next().Start().Add(3 * time.Hour)
	h.setHead(now)

	hist := h.sweep(now)

	first, second := arbitrumDay(t, hist, firstDay), arbitrumDay(t, hist, firstDay.Next())
	if first.OiLongCents != 60_000 || first.OiShortCents != 1_000 {
		t.Errorf("first day oi %d / %d cents, want 60000 / 1000 (500 + 100 long, 10 short)",
			first.OiLongCents, first.OiShortCents)
	}
	if second.OiLongCents != 54_000 || second.OiShortCents != 1_000 {
		t.Errorf("second day oi %d / %d cents, want 54000 / 1000 after the close",
			second.OiLongCents, second.OiShortCents)
	}
}

func TestSweep_FailedDayHoldsBackEveryChainUntilRescanned(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	arb.addFixtureLogs(t, fixture, arb.blockAt(firstDay.Start().Add(5*time.Hour)))
	dayZeroClosed := firstDay.Next().Start().Add(3 * time.Hour)
	h.setHead(dayZeroClosed)
	h.sweepOnly(dayZeroClosed)
	poisoned := arb.blockAt(firstDay.Next().Start().Add(4 * time.Hour))
	arb.setPoison(poisoned, true)
	now := firstDay.Next().Next().Start().Add(3 * time.Hour)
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
	queriesBefore := len(arb.queriedBlocks())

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
	rescanned := arbitrumDay(t, second, firstDay.Next())
	if rescanned.OiLongCents != fixtureDay(firstDay).OiLongCents ||
		rescanned.OiShortCents != fixtureDay(firstDay).OiShortCents {
		t.Errorf("open interest after reopening the store = %d / %d, want the frozen day's",
			rescanned.OiLongCents, rescanned.OiShortCents)
	}
	for _, q := range arb.queriedBlocks()[queriesBefore:] {
		if q[0] < arb.blockAt(firstDay.End()) && q[1] >= arb.blockAt(firstDay.Start()) {
			t.Errorf("rescan read blocks %d-%d of the frozen day", q[0], q[1])
		}
	}
}
