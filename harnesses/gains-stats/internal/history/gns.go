package history

import (
	"fmt"
	"math/big"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/store"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

func gnsDays(
	slug snapshot.ChainSlug,
	cs store.ChainSnapshot,
	first, through utcday.Day,
) ([]snapshot.GnsDay, error) {
	if cs.GnsSupply == nil {
		return nil, nil
	}
	supply := supplyAtDayEnds(cs, first)
	out := []snapshot.GnsDay{}
	for day := first; !day.After(through); day = day.Next() {
		row, ok := cs.Rows[day.String()]
		if !ok {
			continue
		}
		supplyMilli, err := fold.Milli(supply[day.String()])
		if err != nil {
			return nil, fmt.Errorf("%s %s gns supply: %w", slug, day, err)
		}
		g := row.Gns
		out = append(out, snapshot.GnsDay{
			Day:                    day.String(),
			Chain:                  slug,
			SupplyMilli:            int(supplyMilli),
			VaultMintMilli:         int(g.VaultMintMilli),
			RewardsMintMilli:       int(g.RewardsMintMilli),
			BridgeInMilli:          int(g.BridgeInMilli),
			OtherMintMilli:         int(g.OtherMintMilli),
			VaultBurnMilli:         int(g.VaultBurnMilli),
			BuybackBurnMilli:       int(g.BuybackBurnMilli),
			BridgeOutMilli:         int(g.BridgeOutMilli),
			OtherBurnMilli:         int(g.OtherBurnMilli),
			BuybackSpentCents:      int(g.BuybackSpentCents),
			BuybackToTreasuryMilli: int(g.BuybackToTreasuryMilli),
			BuybackToStakingMilli:  int(g.BuybackToStakingMilli),
		})
	}
	return out, nil
}

func supplyAtDayEnds(cs store.ChainSnapshot, first utcday.Day) map[string]*big.Int {
	out := map[string]*big.Int{}
	supply := new(big.Int).Set(cs.GnsSupply)
	for day := cs.FrozenThrough; !day.Before(first); day = day.AddDays(-1) {
		out[day.String()] = new(big.Int).Set(supply)
		if net := cs.Rows[day.String()].Gns.Net; net != nil {
			supply.Sub(supply, net)
		}
	}
	return out
}
