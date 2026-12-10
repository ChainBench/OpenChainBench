package main

import (
	"fmt"
	"math"
)

const (
	highLeverageFloor     = 500.0
	highLeverageMarginUsd = 1000.0
	hoursPerYear          = 24 * 365
	arbitrumBlocksPerHour = 13_500
	bps                   = 1e-4
)

var realizedVolatility = map[string]float64{"BTC": 0.8147, "ETH": 0.8741}

type evBucket struct {
	label string
	lev   float64
	move  float64
}

var highLeverageBuckets = []evBucket{
	{"all", 0, 0.002},
	{"500x-tp010", 500, 0.001},
	{"500x-tp020", 500, 0.002},
	{"500x-tp050", 500, 0.005},
	{"1000x-tp010", 1000, 0.001},
	{"1000x-tp020", 1000, 0.002},
	{"1000x-tp050", 1000, 0.005},
}

type gainCharge int

const (
	chargeNone gainCharge = iota
	chargePapertradeHaircut
	chargeProfitShare
)

type highLeverageProduct struct {
	id                string
	market            string
	minLev, maxLev    float64
	roomAt            func(lev float64) (float64, bool)
	takerLeg          float64
	halfSpread        float64
	feeInTrigger      bool
	closesOnExitValue bool
	charge            gainCharge
	profitShare       float64
	openFeeOfMargin   float64
	maxProfitUsd      float64
	borrowPerHour     func(notional float64) float64
}

func noBorrowing(float64) float64 { return 0 }

var papertradeHaircut = struct {
	baseRate, rateMultiplier, referenceNotional, deadband, winFee float64
	holdbackStart, holdbackEnd, holdbackAmplitude, holdbackTail   float64
	positionMultiplier                                            map[string]float64
}{
	baseRate:           0.1,
	rateMultiplier:     15_000,
	referenceNotional:  1e5,
	deadband:           0.2 * bps,
	winFee:             0.02,
	holdbackStart:      0.75 * bps,
	holdbackEnd:        6 * bps,
	holdbackAmplitude:  3.597,
	holdbackTail:       2,
	positionMultiplier: map[string]float64{"BTC": 814.598, "ETH": 483.979},
}

func papertradeHoldback(move float64) float64 {
	h := papertradeHaircut
	if move <= h.holdbackStart || move >= h.holdbackEnd {
		return 0
	}
	width := h.holdbackEnd - h.holdbackStart
	u := (move - h.holdbackStart) / width
	return h.holdbackAmplitude * width * u * u * math.Pow(1-u, h.holdbackTail)
}

func papertradeKeep(market string, move float64) float64 {
	h := papertradeHaircut
	m := move - h.deadband - papertradeHoldback(move)
	if !(m > 0) {
		return 0
	}
	scale := (1 - h.baseRate) /
		(1 + 1/(m*h.rateMultiplier) + h.referenceNotional/(1e6*m*h.positionMultiplier[market]))
	return (m / move) * scale * (1 - h.winFee)
}

var gainsDegenFeePerBlock = map[string]float64{"BTC": 2.18e-8, "ETH": 2.3782e-8}
var gainsDegenBorrowFloorShare = map[string]float64{"BTC": 0.171, "ETH": 0.185}

const (
	gainsDegenMaxOiUsd       = 3_000_000
	gainsDegenBorrowCapShare = 0.7
	asterShieldBtcHalfSpread = 1 * bps
	asterShieldEthHalfSpread = 2.5 * bps
	asterShieldFlatTakerLeg  = 3 * bps
	asterShieldProfitShare   = 0.1
	asterShieldMaxLeverage   = 1001
	asterShieldMinLeverage   = 10
	asterShieldMaxProfitUsd  = 80_000
	moonOpenFeeOfMargin      = 0.01
	moonProfitShare          = 0.1
	moonMaxLeverage          = 1000
)

func gainsDegenBorrowing(market string) func(float64) float64 {
	perHourAtMaxOi := gainsDegenFeePerBlock[market] * arbitrumBlocksPerHour
	floor := gainsDegenBorrowFloorShare[market]
	return func(notional float64) float64 {
		share := math.Min(math.Max(notional/gainsDegenMaxOiUsd, floor), gainsDegenBorrowCapShare)
		return perHourAtMaxOi * share
	}
}

func asterShieldLostRate(lev float64) float64 {
	if lev <= 500 {
		return 0.7
	}
	return 0.65
}

func liveHighLeverageProduct(t venueTerms) (highLeverageProduct, bool) {
	if _, known := realizedVolatility[t.market]; !known || t.maxLev < highLeverageFloor {
		return highLeverageProduct{}, false
	}
	p := highLeverageProduct{
		market:        t.market,
		minLev:        t.minLev,
		maxLev:        t.maxLev,
		borrowPerHour: noBorrowing,
		roomAt: func(lev float64) (float64, bool) {
			room, _, _, ok := termsAt(t, lev)
			return room / 100, ok
		},
	}
	switch t.venue {
	case "gains", "nova":
		p.id = fmt.Sprintf("%s-x%.0f", t.venue, math.Round(t.maxLev))
		p.takerLeg = t.costPerLeg / 100
		p.feeInTrigger = true
		if t.venue == "gains" {
			p.borrowPerHour = gainsDegenBorrowing(t.market)
		}
	case "papertrade":
		p.id = "papertrade"
		p.charge = chargePapertradeHaircut
	default:
		return highLeverageProduct{}, false
	}
	return p, true
}

func asterShieldProducts(market string) []highLeverageProduct {
	halfSpread := asterShieldBtcHalfSpread
	if market == "ETH" {
		halfSpread = asterShieldEthHalfSpread
	}
	base := highLeverageProduct{
		market:            market,
		minLev:            asterShieldMinLeverage,
		maxLev:            asterShieldMaxLeverage,
		halfSpread:        halfSpread,
		closesOnExitValue: true,
		maxProfitUsd:      asterShieldMaxProfitUsd,
		borrowPerHour:     noBorrowing,
		roomAt: func(lev float64) (float64, bool) {
			return asterShieldLostRate(lev) / lev, true
		},
	}
	profit, flat := base, base
	profit.id, profit.charge, profit.profitShare = "aster-shield-profit", chargeProfitShare, asterShieldProfitShare
	flat.id, flat.takerLeg = "aster-shield-flat", asterShieldFlatTakerLeg
	return []highLeverageProduct{profit, flat}
}

func moonProduct(market string) highLeverageProduct {
	return highLeverageProduct{
		id:                "moon",
		market:            market,
		minLev:            1,
		maxLev:            moonMaxLeverage,
		closesOnExitValue: true,
		charge:            chargeProfitShare,
		profitShare:       moonProfitShare,
		openFeeOfMargin:   moonOpenFeeOfMargin,
		borrowPerHour:     noBorrowing,
		roomAt:            func(lev float64) (float64, bool) { return 1 / lev, true },
	}
}

func highLeverageProducts(terms []venueTerms) []highLeverageProduct {
	var out []highLeverageProduct
	for _, t := range terms {
		if p, ok := liveHighLeverageProduct(t); ok {
			out = append(out, p)
		}
	}
	for _, market := range []string{"BTC", "ETH"} {
		out = append(out, asterShieldProducts(market)...)
		out = append(out, moonProduct(market))
	}
	return out
}

func (p highLeverageProduct) legUsd(notional float64) float64 {
	return (p.takerLeg + p.halfSpread) * notional
}

func (p highLeverageProduct) gainFee(rawGain, roundTrip, move float64) float64 {
	switch p.charge {
	case chargePapertradeHaircut:
		return rawGain * (1 - papertradeKeep(p.market, move))
	case chargeProfitShare:
		return p.profitShare * math.Max(0, rawGain-roundTrip)
	default:
		return 0
	}
}

func (p highLeverageProduct) winCost(margin, notional, move float64) float64 {
	closing := notional
	if p.closesOnExitValue {
		closing = notional * (1 + move)
	}
	roundTrip := p.legUsd(notional) + p.legUsd(closing)
	rawGain := move * notional
	fees := roundTrip + p.openFeeOfMargin*margin + p.gainFee(rawGain, roundTrip, move)
	if p.maxProfitUsd > 0 {
		fees += math.Max(0, rawGain-fees-p.maxProfitUsd)
	}
	return fees
}

func (p highLeverageProduct) liquidationFees(margin, notional float64) float64 {
	openLeg := p.takerLeg * notional
	if p.feeInTrigger {
		openLeg = 0
	}
	return openLeg + p.openFeeOfMargin*margin
}

func (p highLeverageProduct) expectedResultPct(lev, move float64) (float64, bool) {
	if lev < p.minLev || lev > p.maxLev {
		return 0, false
	}
	room, ok := p.roomAt(lev)
	if !ok || room <= 0 {
		return 0, false
	}
	margin := highLeverageMarginUsd
	notional := margin * lev
	pTakeProfit := room / (room + move)
	pLiquidated := 1 - pTakeProfit
	variance := realizedVolatility[p.market] * realizedVolatility[p.market]
	borrowedHours := pTakeProfit * (move*move + 2*move*room) / (3 * variance) * hoursPerYear

	fees := pTakeProfit*p.winCost(margin, notional, move) + pLiquidated*p.liquidationFees(margin, notional)
	forfeited := pLiquidated * (margin - notional*room)
	borrowing := p.borrowPerHour(notional) * notional * borrowedHours
	return -(fees + forfeited + borrowing) / margin * 100, true
}

func publishHighLeverageEV(terms []venueTerms) {
	perpHighLeverageEVPct.Reset()
	for _, p := range highLeverageProducts(terms) {
		for _, b := range highLeverageBuckets {
			lev := b.lev
			if lev == 0 {
				lev = p.maxLev
			}
			ev, ok := p.expectedResultPct(lev, b.move)
			if !ok {
				continue
			}
			perpHighLeverageEVPct.WithLabelValues(p.id, p.market, b.label).Set(ev)
		}
	}
}
