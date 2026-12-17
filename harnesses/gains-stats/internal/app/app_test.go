package app_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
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
	reg     *prometheus.Registry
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
			Bridge: gnsBridge, FirstDay: firstDay, LogWindow: 1_000,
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
	h.reg = prometheus.NewRegistry()
	metrics := health.NewMetrics(h.reg, []snapshot.ChainSlug{"arbitrum", "base"})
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

func (h *harness) arbitrumDrift() float64 {
	h.t.Helper()
	families, err := h.reg.Gather()
	if err != nil {
		h.t.Fatal(err)
	}
	for _, f := range families {
		if f.GetName() != "gains_stats_gns_supply_drift_total" {
			continue
		}
		for _, m := range f.GetMetric() {
			if m.GetLabel()[0].GetValue() == string(snapshot.ChainSlugArbitrum) {
				return m.GetCounter().GetValue()
			}
		}
	}
	h.t.Fatal("no supply drift counter for arbitrum")
	return 0
}

func arbitrumGns(t *testing.T, hist snapshot.History, day utcday.Day) snapshot.GnsDay {
	t.Helper()
	for _, d := range hist.GnsDays {
		if d.Day == day.String() && d.Chain == snapshot.ChainSlugArbitrum {
			return d
		}
	}
	t.Fatalf("no arbitrum gns row for %s", day)
	return snapshot.GnsDay{}
}

func tx(n int64) common.Hash { return common.BigToHash(big.NewInt(n)) }

func e18(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(1e18)) }

func TestSweep_GnsMintAndBurnCauses(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	block := arb.blockAt(firstDay.Start().Add(5 * time.Hour))
	user, zero := common.HexToAddress("0xa11ce"), common.Address{}
	refilled := crypto.Keccak256Hash([]byte("Refilled(address,uint256,uint256)"))
	otc := crypto.Keccak256Hash(
		[]byte("OtcExecuted(uint8,uint256,uint256,uint256,uint256,uint256)"))
	usdc := common.BigToHash(big.NewInt(3))

	arb.addLog(block, fakeLog{address: vaultAddr(3), topics: []common.Hash{refilled},
		words: []*big.Int{big.NewInt(1), big.NewInt(2)}, tx: tx(1)})
	arb.transfer(block, tx(1), zero, user, 100)
	arb.transfer(block, tx(2), zero, diamond, 5)
	arb.addLog(block, fakeLog{address: diamond, topics: []common.Hash{otc, usdc},
		words: []*big.Int{big.NewInt(1_000_000_000), big.NewInt(0), e18(2), e18(3), big.NewInt(0)},
		tx:    tx(3)})
	arb.transfer(block, tx(3), diamond, zero, 10)
	arb.addLog(block, fakeLog{address: gnsBridge, topics: []common.Hash{tx(9)}, tx: tx(4)})
	arb.transfer(block, tx(4), user, zero, 7)
	arb.transfer(block, tx(5), user, zero, 1)
	now := firstDay.AddDays(2).Start().Add(3 * time.Hour)
	arb.transfer(arb.blockAt(now.Add(-150*time.Minute)), tx(6), zero, user, 20)
	arb.transfer(arb.blockAt(now.Add(-140*time.Minute)), tx(7), user, zero, 3)
	arb.transfer(arb.blockAt(now.Add(-30*time.Minute)), tx(8), zero, user, 40)
	h.setHead(now)

	hist := h.sweep(now)

	got := arbitrumGns(t, hist, firstDay)
	want := snapshot.GnsDay{
		Day: firstDay.String(), Chain: snapshot.ChainSlugArbitrum,
		SupplyMilli:      1_000_087_000,
		VaultMintMilli:   100_000,
		RewardsMintMilli: 5_000,
		BuybackBurnMilli: 10_000, BuybackSpentCents: 100_000,
		BuybackToTreasuryMilli: 2_000, BuybackToStakingMilli: 3_000,
		BridgeOutMilli: 7_000,
		OtherBurnMilli: 1_000,
	}
	if got != want {
		t.Errorf("gns day\n got %+v\nwant %+v", got, want)
	}
	if next := arbitrumGns(t, hist, firstDay.Next()); next.SupplyMilli != want.SupplyMilli {
		t.Errorf("supply on a quiet day = %d, want %d", next.SupplyMilli, want.SupplyMilli)
	}
}

func TestSweep_GnsSupplyDriftBookedOnLastFrozenDay(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	day := firstDay.Start().Add(5 * time.Hour)
	arb.transfer(arb.blockAt(day), tx(1), common.Address{}, diamond, 5)
	arb.transfer(arb.blockAt(day.Add(24*time.Hour)), tx(2), diamond, common.Address{}, 2)
	now := firstDay.AddDays(2).Start().Add(3 * time.Hour)
	h.setHead(now)
	h.sweep(now)

	if got := h.arbitrumDrift(); got != 0 {
		t.Fatalf("drift after folded mints and burns = %v, want 0", got)
	}

	arb.mintUnseen(4)
	now = now.Add(24 * time.Hour)
	h.setHead(now)
	hist := h.sweep(now)

	if got := h.arbitrumDrift(); got != 1 {
		t.Errorf("drift after a mint outside the folded logs = %v, want 1", got)
	}
	assertDriftOnDay := func(hist snapshot.History) {
		t.Helper()
		if got := arbitrumGns(t, hist, firstDay).SupplyMilli; got != 1_000_005_000 {
			t.Errorf("first day supply = %d, want 1000005000", got)
		}
		last := arbitrumGns(t, hist, firstDay.AddDays(2))
		if last.OtherMintMilli != 4_000 || last.SupplyMilli != 1_000_007_000 {
			t.Errorf("last frozen day = %+v, want 4000 other mint and 1000007000 supply", last)
		}
	}
	assertDriftOnDay(hist)

	now = now.Add(time.Hour)
	h.setHead(now)
	hist = h.sweep(now)

	if got := h.arbitrumDrift(); got != 0 {
		t.Errorf("drift on the sweep after booking = %v, want 0", got)
	}
	assertDriftOnDay(hist)
}

func TestSweep_GnsAnchorBehindALaggingLogNode(t *testing.T) {
	h := newHarness(t)
	arb := h.fakes[snapshot.ChainSlugArbitrum]
	arb.setLogsLag(time.Hour)
	now := firstDay.Next().Start().Add(3 * time.Hour)
	arb.transfer(arb.blockAt(now.Add(-30*time.Minute)), tx(1), common.Address{}, diamond, 40)
	h.setHead(now)
	h.sweep(now)

	now = now.Add(time.Hour)
	h.setHead(now)
	h.sweep(now)

	if got := h.arbitrumDrift(); got != 0 {
		t.Errorf("drift with logs one hour behind the head = %v, want 0", got)
	}
}
