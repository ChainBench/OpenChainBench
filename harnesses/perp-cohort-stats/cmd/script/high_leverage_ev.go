package main

import (
	"cmp"
	_ "embed"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
)

const (
	highLeverageFloor     = 500.0
	gainsDegenFloor       = 500.0
	highLeverageMarginUsd = 1000.0
	hoursPerYear          = 24 * 365
	bps                   = 1e-4
)

//go:embed perp_cost_params.json
var perpCostParamsJSON []byte

type asterShieldBand struct {
	UpTo         float64 `json:"upTo"`
	LostRate     float64 `json:"lostRate"`
	MaxProfitUsd float64 `json:"maxProfitUsd"`
}

type perpCostParams struct {
	RealizedVolatility map[string]float64 `json:"realizedVolatility"`
	Papertrade         struct {
		BaseRate          float64 `json:"baseRate"`
		ReferenceNotional float64 `json:"referenceNotional"`
		DeadbandBps       float64 `json:"deadbandBps"`
		Holdback          struct {
			BandStartBps float64 `json:"bandStartBps"`
			BandEndBps   float64 `json:"bandEndBps"`
			Amplitude    float64 `json:"amplitude"`
			TailExponent float64 `json:"tailExponent"`
		} `json:"holdback"`
		WinFee float64 `json:"winFee"`
	} `json:"papertrade"`
	GainsBorrowing struct {
		BlocksPerHour float64            `json:"blocksPerHour"`
		MaxOiUsd      map[string]float64 `json:"maxOiUsd"`
		CapShare      float64            `json:"capShare"`
		FeePerBlock   map[string]float64 `json:"feePerBlock"`
		FloorShare    map[string]float64 `json:"floorShare"`
	} `json:"gainsBorrowing"`
	AsterShield struct {
		MinLeverage   float64                      `json:"minLeverage"`
		MaxLeverage   float64                      `json:"maxLeverage"`
		HalfSpreadBps map[string]float64           `json:"halfSpreadBps"`
		FlatTakerBps  float64                      `json:"flatTakerBps"`
		ProfitShare   float64                      `json:"profitShare"`
		Bands         map[string][]asterShieldBand `json:"bands"`
	} `json:"asterShield"`
	Moon struct {
		OpenFeeOfMargin float64 `json:"openFeeOfMargin"`
		MaxLeverage     float64 `json:"maxLeverage"`
		MaxProfitUsd    float64 `json:"maxProfitUsd"`
		Payout          struct {
			BaseRate         float64            `json:"baseRate"`
			MinMove          float64            `json:"minMove"`
			MinPayoutFactor  float64            `json:"minPayoutFactor"`
			MoveExponent     float64            `json:"moveExponent"`
			ReferenceMove    float64            `json:"referenceMove"`
			SizeExponent     float64            `json:"sizeExponent"`
			LiquidityUnitUsd map[string]float64 `json:"liquidityUnitUsd"`
		} `json:"payout"`
	} `json:"moon"`
}

var costParams = mustDecodePerpCostParams(perpCostParamsJSON)

func mustDecodePerpCostParams(raw []byte) perpCostParams {
	var p perpCostParams
	if err := json.Unmarshal(raw, &p); err != nil {
		panic(fmt.Sprintf("perp_cost_params.json: %v", err))
	}
	return p
}

type gtradeProduct struct{ id, borrowing string }

var gtradeHighLeverageProducts = map[string]map[int64]gtradeProduct{
	"gains": {
		300: {"gains-x500", "degen"}, 313: {"gains-x500", "degen"},
		496: {"gains-x500", "x1000"}, 497: {"gains-x500", "x1000"},
	},
	"nova": {300: {"nova-x500", ""}, 313: {"nova-x500", ""}, 458: {"nova-x1000", ""}},
}

type evBucket struct {
	label string
	lev   float64
	move  float64
}

const (
	defaultBucket = "all"
	maxBucket     = "max-tp020"
)

var highLeverageBuckets = []evBucket{
	{defaultBucket, 500, 0.002},
	{"500x-tp010", 500, 0.001},
	{"500x-tp050", 500, 0.005},
	{maxBucket, 0, 0.002},
	{"1000x-tp010", 1000, 0.001},
	{"1000x-tp020", 1000, 0.002},
	{"1000x-tp050", 1000, 0.005},
}

type gainCharge int

const (
	chargeNone gainCharge = iota
	chargePapertradeHaircut
	chargeMoonPayout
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
	haircut           papertradeCurve
	profitShare       float64
	openFeeOfMargin   float64
	maxProfitUsdAt    func(lev float64) float64
	borrowPerHour     func(notional float64) float64
	rungs             []highLeverageProduct
}

func noBorrowing(float64) float64 { return 0 }

func noProfitCap(float64) float64 { return 0 }

func papertradeHoldback(move float64) float64 {
	h := costParams.Papertrade.Holdback
	start, end := h.BandStartBps*bps, h.BandEndBps*bps
	if move <= start || move >= end {
		return 0
	}
	width := end - start
	u := (move - start) / width
	return h.Amplitude * width * u * u * math.Pow(1-u, h.TailExponent)
}

func papertradeKeep(curve papertradeCurve, move float64) float64 {
	p := costParams.Papertrade
	m := move - p.DeadbandBps*bps - papertradeHoldback(move)
	if !(m > 0) {
		return 0
	}
	scale := (1 - p.BaseRate) /
		(1 + 1/(m*curve.rateMultiplier) + p.ReferenceNotional/(1e6*m*curve.positionMultiplier))
	return (m / move) * scale * (1 - p.WinFee)
}

func moonKeep(market string, notional, move float64) float64 {
	p := costParams.Moon.Payout
	size := math.Pow(notional/p.LiquidityUnitUsd[market], p.SizeExponent)
	scale := size * math.Pow(p.ReferenceMove, p.MoveExponent)
	toxicity := scale / math.Pow(math.Max(move, p.MinMove), p.MoveExponent)
	return math.Max(p.MinPayoutFactor, (1-p.BaseRate)/(1+toxicity))
}

func gainsBorrowing(pairGroup, market string) func(float64) float64 {
	b := costParams.GainsBorrowing
	perHourAtMaxOi := b.FeePerBlock[market] * b.BlocksPerHour
	floor := b.FloorShare[market]
	maxOi := b.MaxOiUsd[pairGroup]
	return func(notional float64) float64 {
		share := math.Min(math.Max(notional/maxOi, floor), b.CapShare)
		return perHourAtMaxOi * share
	}
}

func asterShieldBandAt(market string, lev float64) (asterShieldBand, bool) {
	for _, band := range costParams.AsterShield.Bands[market] {
		if lev <= band.UpTo {
			return band, true
		}
	}
	return asterShieldBand{}, false
}

func liveHighLeverageProduct(t venueTerms) (highLeverageProduct, bool) {
	p := highLeverageProduct{
		market:         t.market,
		minLev:         t.minLev,
		maxLev:         t.maxLev,
		borrowPerHour:  noBorrowing,
		maxProfitUsdAt: noProfitCap,
		roomAt: func(lev float64) (float64, bool) {
			room, _, _, ok := termsAt(t, lev)
			return room / 100, ok
		},
	}
	switch t.venue {
	case "gains", "nova":
		product, known := gtradeHighLeverageProducts[t.venue][t.pair]
		if !known {
			return highLeverageProduct{}, false
		}
		p.id = product.id
		p.takerLeg = t.costPerLeg / 100
		p.feeInTrigger = true
		if t.venue == "gains" {
			p.minLev = math.Max(t.minLev, gainsDegenFloor)
			p.borrowPerHour = gainsBorrowing(product.borrowing, t.market)
		}
	case "papertrade":
		p.id = "papertrade"
		p.charge = chargePapertradeHaircut
		p.haircut = t.haircut
		if t.haircut.rateMultiplier <= 0 || t.haircut.positionMultiplier <= 0 {
			logHighLeverageDrop(p.id, p.market, "haircut curve not read")
			return highLeverageProduct{}, false
		}
	default:
		return highLeverageProduct{}, false
	}
	if _, known := costParams.RealizedVolatility[t.market]; !known {
		logHighLeverageDrop(p.id, p.market, "no volatility for this market")
		return highLeverageProduct{}, false
	}
	if t.maxLev < highLeverageFloor {
		reason := fmt.Sprintf("max leverage %.0fx is below %.0fx", t.maxLev, highLeverageFloor)
		logHighLeverageDrop(p.id, p.market, reason)
		return highLeverageProduct{}, false
	}
	return p, true
}

func asterShieldProducts(market string) []highLeverageProduct {
	a := costParams.AsterShield
	base := highLeverageProduct{
		market:            market,
		minLev:            a.MinLeverage,
		maxLev:            a.MaxLeverage,
		halfSpread:        a.HalfSpreadBps[market] * bps,
		closesOnExitValue: true,
		borrowPerHour:     noBorrowing,
		maxProfitUsdAt: func(lev float64) float64 {
			band, _ := asterShieldBandAt(market, lev)
			return band.MaxProfitUsd
		},
		roomAt: func(lev float64) (float64, bool) {
			band, ok := asterShieldBandAt(market, lev)
			return band.LostRate / lev, ok
		},
	}
	profit, flat := base, base
	profit.id, profit.charge = "aster-shield-profit", chargeProfitShare
	profit.profitShare = a.ProfitShare
	flat.id, flat.takerLeg = "aster-shield-flat", a.FlatTakerBps*bps
	return []highLeverageProduct{profit, flat}
}

func moonProduct(market string) highLeverageProduct {
	m := costParams.Moon
	return highLeverageProduct{
		id:                "moon",
		market:            market,
		minLev:            1,
		maxLev:            m.MaxLeverage,
		closesOnExitValue: true,
		charge:            chargeMoonPayout,
		openFeeOfMargin:   m.OpenFeeOfMargin,
		borrowPerHour:     noBorrowing,
		maxProfitUsdAt:    func(float64) float64 { return m.MaxProfitUsd },
		roomAt:            func(lev float64) (float64, bool) { return 1 / lev, true },
	}
}

func highLeverageProducts(terms []venueTerms) []highLeverageProduct {
	var live []highLeverageProduct
	for _, t := range terms {
		if p, ok := liveHighLeverageProduct(t); ok {
			live = append(live, p)
		}
	}
	out := ladders(live)
	for _, market := range []string{"BTC", "ETH"} {
		out = append(out, asterShieldProducts(market)...)
		out = append(out, moonProduct(market))
	}
	return out
}

func ladders(products []highLeverageProduct) []highLeverageProduct {
	byKey := map[highLeverageKey][]highLeverageProduct{}
	var order []highLeverageKey
	for _, p := range products {
		k := highLeverageKey{p.id, p.market}
		if _, seen := byKey[k]; !seen {
			order = append(order, k)
		}
		byKey[k] = append(byKey[k], p)
	}
	out := make([]highLeverageProduct, 0, len(order))
	for _, k := range order {
		out = append(out, ladder(byKey[k]))
	}
	return out
}

func ladder(rungs []highLeverageProduct) highLeverageProduct {
	if len(rungs) == 1 {
		return rungs[0]
	}
	rungs = slices.SortedFunc(slices.Values(rungs), func(a, b highLeverageProduct) int { return cmp.Compare(a.maxLev, b.maxLev) })
	p := rungs[0]
	p.rungs = rungs
	for _, r := range rungs {
		p.minLev = math.Min(p.minLev, r.minLev)
		p.maxLev = math.Max(p.maxLev, r.maxLev)
	}
	p.roomAt = func(lev float64) (float64, bool) {
		r, ok := p.rungAt(lev)
		if !ok {
			return 0, false
		}
		return r.roomAt(lev)
	}
	return p
}

func (p highLeverageProduct) rungAt(lev float64) (highLeverageProduct, bool) {
	for _, r := range p.rungs {
		if lev >= r.minLev && lev <= r.maxLev {
			return r, true
		}
	}
	return highLeverageProduct{}, false
}

func (p highLeverageProduct) legUsd(notional float64) float64 {
	return (p.takerLeg + p.halfSpread) * notional
}

func (p highLeverageProduct) gainFee(rawGain, roundTrip, notional, move float64) float64 {
	switch p.charge {
	case chargePapertradeHaircut:
		return rawGain * (1 - papertradeKeep(p.haircut, move))
	case chargeMoonPayout:
		return rawGain * (1 - moonKeep(p.market, notional, move))
	case chargeProfitShare:
		return p.profitShare * math.Max(0, rawGain-roundTrip)
	default:
		return 0
	}
}

func (p highLeverageProduct) winCost(margin, lev, move float64) float64 {
	notional := margin * lev
	closing := notional
	if p.closesOnExitValue {
		closing = notional * (1 + move)
	}
	roundTrip := p.legUsd(notional) + p.legUsd(closing)
	rawGain := move * notional
	fees := roundTrip + p.openFeeOfMargin*margin + p.gainFee(rawGain, roundTrip, notional, move)
	if limit := p.maxProfitUsdAt(lev); limit > 0 {
		fees += math.Max(0, rawGain-fees-limit)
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
	if len(p.rungs) > 0 {
		r, ok := p.rungAt(lev)
		if !ok {
			return 0, false
		}
		return r.expectedResultPct(lev, move)
	}
	if lev < p.minLev || lev > p.maxLev {
		return 0, false
	}
	room, ok := p.roomAt(lev)
	if !ok || !(room > 0) {
		return 0, false
	}
	margin := highLeverageMarginUsd
	notional := margin * lev
	pTakeProfit := room / (room + move)
	pLiquidated := 1 - pTakeProfit
	vol := costParams.RealizedVolatility[p.market]
	borrowedHours := pTakeProfit * (move*move + 2*move*room) / (3 * vol * vol) * hoursPerYear

	winCost := p.winCost(margin, lev, move)
	fees := pTakeProfit*winCost + pLiquidated*p.liquidationFees(margin, notional)
	forfeited := pLiquidated * (margin - notional*room)
	borrowing := p.borrowPerHour(notional) * notional * borrowedHours
	return -(fees + forfeited + borrowing) / margin * 100, true
}

func logHighLeverageDrop(id, market, reason string) {
	fmt.Printf("[perp-cohort][%s][%s] high-leverage EV skips %q: %s\n",
		id, srcLeverageTerms, market, reason)
}

func (p highLeverageProduct) cannotOpen(lev float64) string {
	switch {
	case lev < p.minLev:
		return fmt.Sprintf("cannot open at %.0fx, its minimum is %.0fx", lev, p.minLev)
	case lev > p.maxLev:
		return fmt.Sprintf("cannot open at %.0fx, its maximum is %.0fx", lev, p.maxLev)
	default:
		return fmt.Sprintf("no room before liquidation at %.0fx", lev)
	}
}

type highLeverageKey struct{ id, market string }

const absentThisPass = "absent from this pass"

func publishHighLeverageEV(terms []venueTerms) map[highLeverageKey]string {
	perpHighLeverageEVPct.Reset()
	outside := map[highLeverageKey]string{}
	for _, p := range highLeverageProducts(terms) {
		for _, b := range highLeverageBuckets {
			lev := b.lev
			if b.label == maxBucket {
				lev = p.maxLev
			}
			ev, ok := p.expectedResultPct(lev, b.move)
			if b.label == defaultBucket {
				outside[highLeverageKey{p.id, p.market}] = ""
				if !ok {
					outside[highLeverageKey{p.id, p.market}] = p.cannotOpen(lev)
				}
			}
			if !ok {
				if b.label == maxBucket {
					logHighLeverageDrop(p.id, p.market, fmt.Sprintf("cannot open at its max %.0fx", lev))
				}
				continue
			}
			perpHighLeverageEVPct.WithLabelValues(p.id, p.market, b.label).Set(ev)
			if b.label == maxBucket {
				fmt.Printf("[perp-cohort][%s][%s] %s at max %.0fx, TP %.1f%%: EV %.2f%%\n",
					p.id, srcLeverageTerms, p.market, lev, b.move*100, ev)
			}
		}
	}
	return outside
}

type defaultViewEvent int

const (
	viewOutside defaultViewEvent = iota
	viewLeft
	viewBack
)

type defaultViewChange struct {
	key    highLeverageKey
	event  defaultViewEvent
	reason string
}

func defaultViewChanges(before, now map[highLeverageKey]string) ([]defaultViewChange, map[highLeverageKey]string) {
	state := maps.Clone(now)
	if state == nil {
		state = map[highLeverageKey]string{}
	}
	for k := range before {
		if _, present := state[k]; !present {
			state[k] = absentThisPass
		}
	}
	var changes []defaultViewChange
	for k, reason := range state {
		was, seen := before[k]
		switch {
		case !seen && reason != "":
			changes = append(changes, defaultViewChange{k, viewOutside, reason})
		case seen && was == "" && reason != "":
			changes = append(changes, defaultViewChange{k, viewLeft, reason})
		case seen && was != "" && reason == "":
			changes = append(changes, defaultViewChange{k, viewBack, ""})
		}
	}
	slices.SortFunc(changes, func(a, b defaultViewChange) int {
		return cmp.Or(cmp.Compare(a.key.id, b.key.id), cmp.Compare(a.key.market, b.key.market))
	})
	return changes, state
}
