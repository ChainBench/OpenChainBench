package fold

import (
	"math/big"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
)

const weiPerMilliGns = 1_000_000_000_000_000

type GnsDay struct {
	VaultMintMilli         int64    `json:"vaultMintMilli"`
	RewardsMintMilli       int64    `json:"rewardsMintMilli"`
	BridgeInMilli          int64    `json:"bridgeInMilli"`
	OtherMintMilli         int64    `json:"otherMintMilli"`
	VaultBurnMilli         int64    `json:"vaultBurnMilli"`
	BuybackBurnMilli       int64    `json:"buybackBurnMilli"`
	BridgeOutMilli         int64    `json:"bridgeOutMilli"`
	OtherBurnMilli         int64    `json:"otherBurnMilli"`
	BuybackSpentCents      int64    `json:"buybackSpentCents"`
	BuybackToTreasuryMilli int64    `json:"buybackToTreasuryMilli"`
	BuybackToStakingMilli  int64    `json:"buybackToStakingMilli"`
	Net                    *big.Int `json:"net"`
}

type gnsSums struct {
	mint, burn            map[gains.SupplyCause]*big.Int
	buybackSpent          map[uint8]*big.Int
	toTreasury, toStaking *big.Int
}

func newGnsSums() *gnsSums {
	return &gnsSums{
		mint:         map[gains.SupplyCause]*big.Int{},
		burn:         map[gains.SupplyCause]*big.Int{},
		buybackSpent: map[uint8]*big.Int{},
		toTreasury:   new(big.Int),
		toStaking:    new(big.Int),
	}
}

func (g *gnsSums) addSupply(e gains.SupplyChange) {
	side := g.burn
	if e.Mint {
		side = g.mint
	}
	if side[e.Cause] == nil {
		side[e.Cause] = new(big.Int)
	}
	side[e.Cause].Add(side[e.Cause], e.Amount)
}

func (g *gnsSums) addBuyback(e gains.Buyback) {
	addTo(g.buybackSpent, e.Collateral, e.CollateralAmount)
	g.toTreasury.Add(g.toTreasury, e.ToTreasury)
	g.toStaking.Add(g.toStaking, e.ToStaking)
}

func (g *gnsSums) day(cents func(uint8, *big.Int) int64) GnsDay {
	net := new(big.Int)
	for _, v := range g.mint {
		net.Add(net, v)
	}
	for _, v := range g.burn {
		net.Sub(net, v)
	}
	out := GnsDay{
		VaultMintMilli:         Milli(g.mint[gains.CauseVault]),
		RewardsMintMilli:       Milli(g.mint[gains.CauseRewards]),
		BridgeInMilli:          Milli(g.mint[gains.CauseBridge]),
		OtherMintMilli:         Milli(g.mint[gains.CauseOther]),
		VaultBurnMilli:         Milli(g.burn[gains.CauseVault]),
		BuybackBurnMilli:       Milli(g.burn[gains.CauseBuyback]),
		BridgeOutMilli:         Milli(g.burn[gains.CauseBridge]),
		OtherBurnMilli:         Milli(g.burn[gains.CauseOther]),
		BuybackToTreasuryMilli: Milli(g.toTreasury),
		BuybackToStakingMilli:  Milli(g.toStaking),
		Net:                    net,
	}
	for idx, amount := range g.buybackSpent {
		out.BuybackSpentCents += cents(idx, amount)
	}
	return out
}

func Milli(raw *big.Int) int64 {
	if raw == nil || raw.Sign() == 0 {
		return 0
	}
	unit := big.NewInt(weiPerMilliGns)
	half := new(big.Int).Quo(unit, big.NewInt(2))
	return new(big.Int).Quo(new(big.Int).Add(raw, half), unit).Int64()
}
