package history_test

import (
	"errors"
	"math/big"
	"testing"
	"time"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/history"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/store"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

func TestProject_TradersAcrossChainsAndWindows(t *testing.T) {
	d0 := utcday.MustParse("2026-01-01")
	chains := []chain.Chain{
		{Slug: snapshot.ChainSlugArbitrum, FirstDay: d0},
		{Slug: snapshot.ChainSlugBase, FirstDay: d0.Next()},
	}
	rows := func(byDay map[utcday.Day][]uint32) map[string]store.Row {
		out := map[string]store.Row{}
		for d, ids := range byDay {
			out[d.String()] = store.Row{ChainDay: fold.ChainDay{Day: d}, TraderIDs: ids}
		}
		return out
	}
	d1, d8 := d0.Next(), addDays(d0, 8)
	snap := store.Snapshot{Chains: map[snapshot.ChainSlug]store.ChainSnapshot{
		snapshot.ChainSlugArbitrum: {
			FrozenThrough: d8,
			Rows:          rows(map[utcday.Day][]uint32{d0: {1, 2}, d1: {2}, d8: {3}}),
		},
		snapshot.ChainSlugBase: {
			FrozenThrough: d8,
			Rows:          rows(map[utcday.Day][]uint32{d1: {1, 4}}),
		},
	}}

	h, _, ok := history.Project(chains, snap, time.Unix(0, 0))

	if !ok || h.CompleteThrough != d8.String() || len(h.TotalDays) != 9 {
		t.Fatalf("ok=%v completeThrough=%s days=%d", ok, h.CompleteThrough, len(h.TotalDays))
	}
	day1 := h.TotalDays[1]
	if day1.Traders != 3 || day1.NewTraders != 1 || day1.Traders7D != 3 {
		t.Errorf("day 1 totals = %+v, want 3 traders, 1 new, 3 over 7 days", day1)
	}
	day8 := h.TotalDays[8]
	if day8.Traders7D != 1 || day8.Traders30D != 4 || day8.NewTraders != 1 {
		t.Errorf("day 8 totals = %+v, want 1 over 7 days, 4 over 30, 1 new", day8)
	}
	for _, row := range h.ChainDays {
		if row.Chain == snapshot.ChainSlugBase && row.Day == d0.String() {
			t.Errorf("base has a row on %s, before its first day", d0)
		}
		if row.Chain == snapshot.ChainSlugBase && row.Day == d1.String() && row.NewTraders != 2 {
			t.Errorf(
				"base new traders on its first day = %d, want 2 (new to the chain)",
				row.NewTraders,
			)
		}
	}
}

func TestProject_CompleteThroughIsTheSlowestChain(t *testing.T) {
	d0 := utcday.MustParse("2026-01-01")
	chains := []chain.Chain{
		{Slug: snapshot.ChainSlugArbitrum, FirstDay: d0},
		{Slug: snapshot.ChainSlugBase, FirstDay: d0},
	}
	snap := store.Snapshot{Chains: map[snapshot.ChainSlug]store.ChainSnapshot{
		snapshot.ChainSlugArbitrum: {FrozenThrough: addDays(d0, 5)},
		snapshot.ChainSlugBase:     {FrozenThrough: addDays(d0, 2)},
	}}

	h, _, ok := history.Project(chains, snap, time.Unix(0, 0))

	if !ok || h.CompleteThrough != addDays(d0, 2).String() {
		t.Fatalf("completeThrough = %s, want %s", h.CompleteThrough, addDays(d0, 2))
	}
}

func TestProject_NegativeGnsSupplyLeavesOnlyThatChainOut(t *testing.T) {
	d0 := utcday.MustParse("2026-01-01")
	chains := []chain.Chain{
		{Slug: snapshot.ChainSlugArbitrum, FirstDay: d0},
		{Slug: snapshot.ChainSlugBase, FirstDay: d0},
	}
	gns := func(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(1e18)) }
	rows := func(lastNet int64) map[string]store.Row {
		return map[string]store.Row{
			d0.String(): {ChainDay: fold.ChainDay{Day: d0, Gns: fold.GnsDay{Net: new(big.Int)}}},
			d0.Next().String(): {
				ChainDay: fold.ChainDay{Day: d0.Next(), Gns: fold.GnsDay{Net: gns(lastNet)}},
			},
		}
	}
	snap := store.Snapshot{Chains: map[snapshot.ChainSlug]store.ChainSnapshot{
		snapshot.ChainSlugArbitrum: {FrozenThrough: d0.Next(), GnsSupply: gns(1), Rows: rows(5)},
		snapshot.ChainSlugBase:     {FrozenThrough: d0.Next(), GnsSupply: gns(3), Rows: rows(0)},
	}}

	h, gaps, ok := history.Project(chains, snap, time.Unix(0, 0))

	if !ok {
		t.Fatal("history not published")
	}
	if len(gaps) != 1 || gaps[0].Chain != snapshot.ChainSlugArbitrum ||
		!errors.Is(gaps[0].Err, fold.ErrOutOfRange) {
		t.Fatalf("gaps = %+v, want arbitrum out of range", gaps)
	}
	if len(h.GnsDays) != 2 || h.GnsDays[0].Chain != snapshot.ChainSlugBase ||
		h.GnsDays[1].SupplyMilli != 3_000 {
		t.Errorf("gns days = %+v, want base only at 3 GAINS", h.GnsDays)
	}
}

func addDays(d utcday.Day, n int) utcday.Day {
	for range n {
		d = d.Next()
	}
	return d
}
