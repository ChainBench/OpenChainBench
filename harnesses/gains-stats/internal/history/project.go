package history

import (
	"sort"
	"time"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/store"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

const (
	week  = 7
	month = 30
)

type GnsGap struct {
	Chain snapshot.ChainSlug
	Err   error
}

func Project(
	chains []chain.Chain,
	snap store.Snapshot,
	generatedAt time.Time,
) (snapshot.History, []GnsGap, bool) {
	through, ok := completeThrough(chains, snap)
	first := chain.FirstDay(chains)
	h := snapshot.History{
		Version:        1,
		GeneratedAt:    generatedAt.UTC(),
		FirstDay:       first.String(),
		Chains:         make([]snapshot.Chain, 0, len(chains)),
		Collaterals:    []snapshot.Collateral{},
		ChainDays:      []snapshot.ChainDay{},
		CollateralDays: []snapshot.CollateralDay{},
		TotalDays:      []snapshot.TotalDay{},
		GnsDays:        []snapshot.GnsDay{},
	}
	if !ok || through.Before(first) {
		return h, nil, false
	}
	h.CompleteThrough = through.String()
	for _, c := range chains {
		h.Chains = append(h.Chains, snapshot.Chain{Slug: c.Slug, Name: c.Name, ChainId: int(c.ID)})
		h.Collaterals = append(
			h.Collaterals,
			collaterals(c.Slug, snap.Chains[c.Slug].Collaterals)...)
	}
	traders := newTraderCounter()
	for day := first; !day.After(through); day = day.Next() {
		dayIDs := map[uint32]struct{}{}
		for _, c := range chains {
			if day.Before(c.FirstDay) {
				continue
			}
			row, symbols := snap.Chains[c.Slug].Rows[day.String()], snap.Chains[c.Slug].Collaterals
			newOnChain := traders.seeChain(c.Slug, row.TraderIDs)
			h.ChainDays = append(h.ChainDays, chainDay(day, c.Slug, row, newOnChain))
			h.CollateralDays = append(
				h.CollateralDays,
				collateralDays(day, c.Slug, row, symbols)...)
			for _, id := range row.TraderIDs {
				dayIDs[id] = struct{}{}
			}
		}
		h.TotalDays = append(h.TotalDays, traders.total(day, dayIDs))
	}
	var gaps []GnsGap
	for _, c := range chains {
		days, err := gnsDays(c.Slug, snap.Chains[c.Slug], first, through)
		if err != nil {
			gaps = append(gaps, GnsGap{Chain: c.Slug, Err: err})
			continue
		}
		h.GnsDays = append(h.GnsDays, days...)
	}
	sort.SliceStable(h.GnsDays, func(i, j int) bool { return h.GnsDays[i].Day < h.GnsDays[j].Day })
	return h, gaps, true
}

func completeThrough(chains []chain.Chain, snap store.Snapshot) (utcday.Day, bool) {
	var through utcday.Day
	for _, c := range chains {
		frozen := snap.Chains[c.Slug].FrozenThrough
		if frozen.IsZero() {
			return utcday.Day{}, false
		}
		if through.IsZero() || frozen.Before(through) {
			through = frozen
		}
	}
	return through, !through.IsZero()
}

func collaterals(slug snapshot.ChainSlug, meta map[uint8]fold.Collateral) []snapshot.Collateral {
	out := make([]snapshot.Collateral, 0, len(meta))
	for idx, c := range meta {
		out = append(out, snapshot.Collateral{Chain: slug, Index: int(idx), Symbol: c.Symbol})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Index < out[j].Index })
	return out
}

func chainDay(
	day utcday.Day,
	slug snapshot.ChainSlug,
	row store.Row,
	newTraders int,
) snapshot.ChainDay {
	out := snapshot.ChainDay{
		Day:              day.String(),
		Chain:            slug,
		GovFeeCents:      int(row.GovFeeCents),
		VaultFeeCents:    int(row.VaultFeeCents),
		StakerFeeCents:   int(row.StakerFeeCents),
		TriggerFeeCents:  int(row.TriggerFeeCents),
		ReferralFeeCents: int(row.ReferralFeeCents),
		HoldingFeeCents:  int(row.HoldingFeeCents),
		Actions:          row.Actions,
		Traders:          len(row.TraderIDs),
		NewTraders:       newTraders,
	}
	for _, c := range row.Collaterals {
		out.VolumeCents += int(c.VolumeCents)
		out.TradingFeeCents += int(c.TradingFeeCents)
		out.LiquidationFeeCents += int(c.LiquidationFeeCents)
		out.OiLongCents += int(c.OiLongCents)
		out.OiShortCents += int(c.OiShortCents)
	}
	return out
}

func collateralDays(
	day utcday.Day,
	slug snapshot.ChainSlug,
	row store.Row,
	meta map[uint8]fold.Collateral,
) []snapshot.CollateralDay {
	out := make([]snapshot.CollateralDay, 0, len(row.Collaterals))
	for idx, c := range row.Collaterals {
		out = append(out, snapshot.CollateralDay{
			Day:         day.String(),
			Chain:       slug,
			Collateral:  meta[idx].Symbol,
			VolumeCents: int(c.VolumeCents),
			FeeCents:    int(c.TradingFeeCents + c.LiquidationFeeCents),
			OiCents:     int(c.OiLongCents + c.OiShortCents),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Collateral < out[j].Collateral })
	return out
}
