package fold

import (
	"bytes"
	"errors"
	"fmt"
	"math/big"
	"sort"

	"github.com/ethereum/go-ethereum/common"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

const (
	usdE8          = 100_000_000
	centsScale     = 1_000_000
	maxSafeInteger = 1<<53 - 1
)

var ErrOutOfRange = errors.New("value beyond the published integer range")

type Collateral struct {
	Symbol    string   `json:"symbol"`
	Precision *big.Int `json:"precision"`
	Stable    bool     `json:"stable"`
}

type CollateralDay struct {
	VolumeCents         int64 `json:"volumeCents"`
	TradingFeeCents     int64 `json:"tradingFeeCents"`
	LiquidationFeeCents int64 `json:"liquidationFeeCents"`
	OiLongCents         int64 `json:"oiLongCents"`
	OiShortCents        int64 `json:"oiShortCents"`
}

type ChainDay struct {
	Day              utcday.Day              `json:"day"`
	Actions          int                     `json:"actions"`
	GovFeeCents      int64                   `json:"govFeeCents"`
	VaultFeeCents    int64                   `json:"vaultFeeCents"`
	StakerFeeCents   int64                   `json:"stakerFeeCents"`
	TriggerFeeCents  int64                   `json:"triggerFeeCents"`
	ReferralFeeCents int64                   `json:"referralFeeCents"`
	HoldingFeeCents  int64                   `json:"holdingFeeCents"`
	Collaterals      map[uint8]CollateralDay `json:"collaterals"`
	Gns              GnsDay                  `json:"gns"`
	Traders          []common.Address        `json:"-"`
}

type NoPriceError struct {
	Day        utcday.Day
	Collateral uint8
}

func (e *NoPriceError) Error() string {
	return fmt.Sprintf("%s: no USD price for collateral %d", e.Day, e.Collateral)
}

type UnknownCollateralError struct {
	Collateral uint8
}

func (e *UnknownCollateralError) Error() string {
	return fmt.Sprintf("event on unknown collateral %d", e.Collateral)
}

type sums struct {
	volume, tradingFee, liqFee, holding map[uint8]*big.Int
	shares                              map[gains.FeeKind]map[uint8]*big.Int
	priceSum                            map[uint8]*big.Int
	priceCount                          map[uint8]int64
	traders                             map[common.Address]struct{}
	actions                             int
	gns                                 *gnsSums
}

func newSums() *sums {
	return &sums{
		volume:     map[uint8]*big.Int{},
		tradingFee: map[uint8]*big.Int{},
		liqFee:     map[uint8]*big.Int{},
		holding:    map[uint8]*big.Int{},
		shares:     map[gains.FeeKind]map[uint8]*big.Int{},
		priceSum:   map[uint8]*big.Int{},
		priceCount: map[uint8]int64{},
		traders:    map[common.Address]struct{}{},
		gns:        newGnsSums(),
	}
}

func Day(
	day utcday.Day,
	collaterals map[uint8]Collateral,
	prev Carry,
	events []gains.Event,
) (ChainDay, Carry, error) {
	next := prev.clone()
	s := newSums()
	for _, ev := range ordered(events) {
		if err := s.add(ev, collaterals, next); err != nil {
			return ChainDay{}, Carry{}, err
		}
	}
	prices, err := dayPrices(day, collaterals, s, next)
	if err != nil {
		return ChainDay{}, Carry{}, err
	}
	next.Prices = prices
	row, err := s.row(day, collaterals, prices, next)
	if err != nil {
		return ChainDay{}, Carry{}, err
	}
	return row, next, nil
}

func ordered(events []gains.Event) []gains.Event {
	out := make([]gains.Event, len(events))
	copy(out, events)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].At(), out[j].At()
		if a.Block != b.Block {
			return a.Block < b.Block
		}
		return a.Index < b.Index
	})
	return out
}

func (s *sums) add(ev gains.Event, collaterals map[uint8]Collateral, next Carry) error {
	switch e := ev.(type) {
	case gains.Fee:
		if _, ok := collaterals[e.Collateral]; !ok {
			return &UnknownCollateralError{Collateral: e.Collateral}
		}
		s.actions++
		s.traders[e.Trader] = struct{}{}
		addTo(s.volume, e.Collateral, e.PositionSize)
		if e.IsLiquidation() {
			addTo(s.liqFee, e.Collateral, e.TotalFees)
			return nil
		}
		addTo(s.tradingFee, e.Collateral, e.TotalFees)
	case gains.FeeShare:
		if s.shares[e.Kind] == nil {
			s.shares[e.Kind] = map[uint8]*big.Int{}
		}
		addTo(s.shares[e.Kind], e.Collateral, e.Amount)
	case gains.SupplyChange:
		s.gns.addSupply(e)
	case gains.Buyback:
		s.gns.addBuyback(e)
	case gains.HoldingFee:
		addTo(s.holding, e.Collateral, e.ToVault)
	case gains.Price:
		addTo(s.priceSum, e.Collateral, e.UsdE8)
		s.priceCount[e.Collateral]++
	case gains.Oi:
		key := OiKey{Collateral: e.Collateral, Pair: e.Pair}
		next.Oi[key] = OiSides{Long: e.Long, Short: e.Short}
	case gains.OiBeforeV10:
		key := OiKey{Collateral: e.Collateral, Pair: e.Pair}
		next.OiBeforeV10[key] = OiSides{Long: e.Long, Short: e.Short}
	}
	return nil
}

func dayPrices(
	day utcday.Day,
	collaterals map[uint8]Collateral,
	s *sums,
	carry Carry,
) (map[uint8]*big.Int, error) {
	prices := map[uint8]*big.Int{}
	for idx, c := range collaterals {
		switch {
		case c.Stable:
			prices[idx] = big.NewInt(usdE8)
		case s.priceCount[idx] > 0:
			prices[idx] = new(big.Int).Quo(s.priceSum[idx], big.NewInt(s.priceCount[idx]))
		case carry.Prices[idx] != nil:
			prices[idx] = carry.Prices[idx]
		}
	}
	for idx := range s.priced(carry) {
		if _, ok := collaterals[idx]; !ok {
			return nil, &UnknownCollateralError{Collateral: idx}
		}
		if prices[idx] == nil {
			return nil, &NoPriceError{Day: day, Collateral: idx}
		}
	}
	return prices, nil
}

func (s *sums) priced(carry Carry) map[uint8]struct{} {
	need := map[uint8]struct{}{}
	for _, m := range []map[uint8]*big.Int{s.volume, s.tradingFee, s.liqFee, s.holding} {
		for idx := range m {
			need[idx] = struct{}{}
		}
	}
	for _, m := range s.shares {
		for idx := range m {
			need[idx] = struct{}{}
		}
	}
	for idx := range s.gns.buybackSpent {
		need[idx] = struct{}{}
	}
	for _, book := range []map[OiKey]OiSides{carry.Oi, carry.OiBeforeV10} {
		for k, sides := range book {
			if sides.Long.Sign() != 0 || sides.Short.Sign() != 0 {
				need[k.Collateral] = struct{}{}
			}
		}
	}
	return need
}

func (s *sums) row(
	day utcday.Day,
	collaterals map[uint8]Collateral,
	prices map[uint8]*big.Int,
	carry Carry,
) (ChainDay, error) {
	conv := &conversion{}
	cents := func(idx uint8, amount *big.Int) int64 {
		return conv.keep(Cents(amount, collaterals[idx].Precision, prices[idx]))
	}
	centsBeforeV10 := func(idx uint8, amount *big.Int) int64 {
		return conv.keep(Cents(amount, gains.PrecisionBeforeV10, prices[idx]))
	}
	row := ChainDay{Day: day, Actions: s.actions, Collaterals: map[uint8]CollateralDay{}}
	longs, shorts := openInterest(carry.Oi)
	oldLongs, oldShorts := openInterest(carry.OiBeforeV10)
	for idx := range s.priced(carry) {
		row.Collaterals[idx] = CollateralDay{
			VolumeCents:         cents(idx, s.volume[idx]),
			TradingFeeCents:     cents(idx, s.tradingFee[idx]),
			LiquidationFeeCents: cents(idx, s.liqFee[idx]),
			OiLongCents:         cents(idx, longs[idx]) + centsBeforeV10(idx, oldLongs[idx]),
			OiShortCents:        cents(idx, shorts[idx]) + centsBeforeV10(idx, oldShorts[idx]),
		}
		row.HoldingFeeCents += cents(idx, s.holding[idx])
	}
	for kind, byCollateral := range s.shares {
		var total int64
		for idx, amount := range byCollateral {
			total += cents(idx, amount)
		}
		row.addShare(kind, total)
	}
	row.Traders = sortedAddresses(s.traders)
	row.Gns = s.gns.day(cents, conv)
	if conv.err != nil {
		return ChainDay{}, fmt.Errorf("%s: %w", day, conv.err)
	}
	return row, nil
}

type conversion struct{ err error }

func (c *conversion) keep(v int64, err error) int64 {
	if err != nil && c.err == nil {
		c.err = err
	}
	return v
}

func (r *ChainDay) addShare(kind gains.FeeKind, cents int64) {
	switch kind {
	case gains.FeeGov:
		r.GovFeeCents += cents
	case gains.FeeVault, gains.FeeVaultOc:
		r.VaultFeeCents += cents
	case gains.FeeOtc:
		r.StakerFeeCents += cents
	case gains.FeeReferral:
		r.ReferralFeeCents += cents
	case gains.FeeTrigger:
		r.TriggerFeeCents += cents
	}
}

func Cents(amount, precision, priceE8 *big.Int) (int64, error) {
	if amount == nil || amount.Sign() == 0 {
		return 0, nil
	}
	return roundQuo(
		new(big.Int).Mul(amount, priceE8),
		new(big.Int).Mul(precision, big.NewInt(centsScale)),
	)
}

func roundQuo(num, den *big.Int) (int64, error) {
	q := new(big.Int).Add(num, new(big.Int).Quo(den, big.NewInt(2)))
	q.Quo(q, den)
	if q.CmpAbs(big.NewInt(maxSafeInteger)) > 0 {
		return 0, ErrOutOfRange
	}
	return q.Int64(), nil
}

func addTo(m map[uint8]*big.Int, idx uint8, v *big.Int) {
	if m[idx] == nil {
		m[idx] = new(big.Int)
	}
	m[idx].Add(m[idx], v)
}

func sortedAddresses(set map[common.Address]struct{}) []common.Address {
	out := make([]common.Address, 0, len(set))
	for a := range set {
		out = append(out, a)
	}
	sort.Slice(out, func(i, j int) bool { return bytes.Compare(out[i][:], out[j][:]) < 0 })
	return out
}
