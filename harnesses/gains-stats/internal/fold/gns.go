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

func (g *gnsSums) day(cents func(uint8, *big.Int) int64, conv *conversion) GnsDay {
	milli := func(raw *big.Int) int64 { return conv.keep(Milli(raw)) }
	net := new(big.Int)
	for _, v := range g.mint {
		net.Add(net, v)
	}
	for _, v := range g.burn {
		net.Sub(net, v)
	}
	out := GnsDay{
		VaultMintMilli:         milli(g.mint[gains.CauseVault]),
		RewardsMintMilli:       milli(g.mint[gains.CauseRewards]),
		BridgeInMilli:          milli(g.mint[gains.CauseBridge]),
		OtherMintMilli:         milli(g.mint[gains.CauseOther]),
		VaultBurnMilli:         milli(g.burn[gains.CauseVault]),
		BuybackBurnMilli:       milli(g.burn[gains.CauseBuyback]),
		BridgeOutMilli:         milli(g.burn[gains.CauseBridge]),
		OtherBurnMilli:         milli(g.burn[gains.CauseOther]),
		BuybackToTreasuryMilli: milli(g.toTreasury),
		BuybackToStakingMilli:  milli(g.toStaking),
		Net:                    net,
	}
	for idx, amount := range g.buybackSpent {
		out.BuybackSpentCents += cents(idx, amount)
	}
	return out
}

func (g GnsDay) WithDrift(drift *big.Int) (GnsDay, error) {
	magnitude, err := Milli(new(big.Int).Abs(drift))
	if err != nil {
		return GnsDay{}, err
	}
	if drift.Sign() > 0 {
		g.OtherMintMilli += magnitude
	} else {
		g.OtherBurnMilli += magnitude
	}
	g.Net = new(big.Int).Add(g.Net, drift)
	return g, nil
}

func Milli(raw *big.Int) (int64, error) {
	if raw == nil {
		return 0, nil
	}
	if raw.Sign() < 0 {
		return 0, ErrOutOfRange
	}
	return roundQuo(raw, big.NewInt(weiPerMilliGns))
}
