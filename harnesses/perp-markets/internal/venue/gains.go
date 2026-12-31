package venue

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	gainsCarryCollateral  = "USDC"
	gainsQuote            = "USD"
	gainsDelistedLeverage = 1000
	gainsTokenScale       = 1e18
	gainsSkewScale        = 1e26
	gainsVelocityCapScale = 1e7
	gainsRateCapScale     = 1e10
	gainsFundingRateScale = 1e18
	gainsBorrowRateScale  = 1e10
	gainsPercent          = 100
	gainsAprMultiplierCap = 100
	gainsSecondsPerYear   = 365 * 24 * 60 * 60
)

func gainsCryptoBase(group, from string) (string, bool) {
	switch group {
	case "crypto", "altcoins":
		return from, true
	case "crypto-degen", "crypto-degen-ladder":
		return strings.TrimSuffix(from, "DEGEN"), true
	case "crypto-top-ladder":
		return strings.TrimSuffix(from, "1000"), true
	default:
		return "", false
	}
}

type Gains struct {
	client     *http.Client
	baseURL    string
	pricingURL string
}

func NewGains(client *http.Client, baseURL, pricingURL string) *Gains {
	return &Gains{client: client, baseURL: baseURL, pricingURL: pricingURL}
}

func (*Gains) Name() string { return "gains" }

func (*Gains) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type gainsTradingVariables struct {
	LastRefreshed time.Time   `json:"lastRefreshed"`
	Pairs         []gainsPair `json:"pairs"`
	Groups        []struct {
		Name string `json:"name"`
	} `json:"groups"`
	PairInfos struct {
		MaxLeverages []json.Number `json:"maxLeverages"`
	} `json:"pairInfos"`
	Collaterals []gainsCollateral `json:"collaterals"`
}

type gainsPair struct {
	From       string `json:"from"`
	To         string `json:"to"`
	GroupIndex string `json:"groupIndex"`
}

type gainsCollateral struct {
	Symbol string `json:"symbol"`
	Config struct {
		Decimals int `json:"decimals"`
	} `json:"collateralConfig"`
	Prices struct {
		CollateralPriceUsd float64 `json:"collateralPriceUsd"`
	} `json:"prices"`
	PairOis []struct {
		Collateral struct {
			Long  string `json:"oiLongCollateral"`
			Short string `json:"oiShortCollateral"`
		} `json:"collateral"`
		Token struct {
			Long  string `json:"oiLongToken"`
			Short string `json:"oiShortToken"`
		} `json:"token"`
	} `json:"pairOis"`
	FundingFees struct {
		PairParams []gainsFundingParams `json:"pairParams"`
		PairData   []gainsFundingData   `json:"pairData"`
	} `json:"fundingFees"`
	BorrowingFees struct {
		V1 struct {
			Pairs []struct {
				FeePerBlock string `json:"feePerBlock"`
				Groups      []struct {
					GroupIndex string `json:"groupIndex"`
				} `json:"groups"`
			} `json:"pairs"`
			Groups []struct {
				FeePerBlock string `json:"feePerBlock"`
			} `json:"groups"`
		} `json:"v1"`
		V2 struct {
			PairParams []struct {
				BorrowingRatePerSecondP string `json:"borrowingRatePerSecondP"`
			} `json:"pairParams"`
		} `json:"v2"`
	} `json:"borrowingFees"`
}

type gainsFundingParams struct {
	SkewCoefficientPerYear     string `json:"skewCoefficientPerYear"`
	AbsoluteVelocityPerYearCap string `json:"absoluteVelocityPerYearCap"`
	AbsoluteRatePerSecondCap   string `json:"absoluteRatePerSecondCap"`
	ThetaThresholdUsd          string `json:"thetaThresholdUsd"`
	FundingFeesEnabled         bool   `json:"fundingFeesEnabled"`
	AprMultiplierEnabled       bool   `json:"aprMultiplierEnabled"`
}

type gainsFundingData struct {
	LastFundingRatePerSecondP string `json:"lastFundingRatePerSecondP"`
	LastFundingUpdateTs       string `json:"lastFundingUpdateTs"`
}

type gainsCharts struct {
	Closes []*float64 `json:"closes"`
}

func (g *Gains) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var tv gainsTradingVariables
	if err := getJSON(ctx, g.client, g.baseURL+"/trading-variables", &tv); err != nil {
		return nil, err
	}
	tv.Pairs = withoutTrailingBlanks(tv.Pairs)
	var charts gainsCharts
	if err := getJSON(ctx, g.client, g.pricingURL+"/charts", &charts); err != nil {
		return nil, err
	}
	if err := tv.check(len(charts.Closes)); err != nil {
		return nil, err
	}
	markets := make([]snapshot.Market, 0, len(tv.Pairs))
	for i := range tv.Pairs {
		m, ok, err := g.market(tv, i, charts.Closes[i])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func withoutTrailingBlanks(pairs []gainsPair) []gainsPair {
	n := len(pairs)
	for n > 0 && pairs[n-1].From == "" && pairs[n-1].To == "" {
		n--
	}
	return pairs[:n]
}

func (tv gainsTradingVariables) check(prices int) error {
	pairs := len(tv.Pairs)
	if prices != pairs || len(tv.PairInfos.MaxLeverages) != pairs || len(tv.Collaterals) == 0 {
		return decodeError(
			"gains: %d pairs, %d prices, %d leverages, %d collaterals",
			pairs, prices, len(tv.PairInfos.MaxLeverages), len(tv.Collaterals),
		)
	}
	for _, c := range tv.Collaterals {
		if len(c.PairOis) != pairs || c.Config.Decimals <= 0 || c.Prices.CollateralPriceUsd <= 0 {
			return decodeError(
				"gains collateral %s: %d pair OIs for %d pairs, decimals %d, price %v",
				c.Symbol,
				len(c.PairOis),
				pairs,
				c.Config.Decimals,
				c.Prices.CollateralPriceUsd,
			)
		}
	}
	return nil
}

func (g *Gains) market(
	tv gainsTradingVariables,
	i int,
	close *float64,
) (snapshot.Market, bool, error) {
	p := tv.Pairs[i]
	venueSymbol := p.From + "/" + p.To
	group, err := tv.group(i)
	if err != nil {
		return snapshot.Market{}, false, err
	}
	base, crypto := gainsCryptoBase(group, p.From)
	if p.To != gainsQuote || !crypto || close == nil || tv.delisted(i) {
		return snapshot.Market{}, false, nil
	}
	m, ok := newMarket(listing{venue: g.Name(), venueSymbol: venueSymbol, base: base},
		contractPrices{mark: *close})
	if !ok {
		return snapshot.Market{}, false, nil
	}
	split, err := tv.openInterest(i, venueSymbol)
	if err != nil {
		return snapshot.Market{}, false, err
	}
	m.OpenInterestSplit = split
	carry, err := tv.carry(i, venueSymbol, *close)
	if err != nil {
		return snapshot.Market{}, false, err
	}
	m.Carry = carry
	return m, true, nil
}

func (tv gainsTradingVariables) group(i int) (string, error) {
	gi, err := strconv.Atoi(tv.Pairs[i].GroupIndex)
	if err != nil || gi < 0 || gi >= len(tv.Groups) {
		return "", decodeError("gains pair %d: group %q", i, tv.Pairs[i].GroupIndex)
	}
	return tv.Groups[gi].Name, nil
}

func (tv gainsTradingVariables) delisted(i int) bool {
	lev, err := tv.PairInfos.MaxLeverages[i].Int64()
	return err == nil && lev > 0 && lev < gainsDelistedLeverage
}

func (tv gainsTradingVariables) openInterest(
	i int,
	venueSymbol string,
) (*snapshot.OpenInterestSplit, error) {
	n := numbers{venueSymbol: venueSymbol}
	var long, short float64
	for _, c := range tv.Collaterals {
		usdPerUnit := c.Prices.CollateralPriceUsd / math.Pow10(c.Config.Decimals)
		oi := c.PairOis[i].Collateral
		long += n.required(c.Symbol+" oiLongCollateral", oi.Long) * usdPerUnit
		short += n.required(c.Symbol+" oiShortCollateral", oi.Short) * usdPerUnit
	}
	if n.err != nil {
		return nil, n.err
	}
	return openInterestSplit(venueSymbol, long, short)
}

func (tv gainsTradingVariables) carry(
	i int,
	venueSymbol string,
	price float64,
) (*snapshot.Carry, error) {
	c, ok := tv.carryCollateral()
	if !ok {
		return nil, decodeError("gains: no %s vault to read the carry from", gainsCarryCollateral)
	}
	pairs := len(tv.Pairs)
	if len(c.FundingFees.PairParams) != pairs || len(c.FundingFees.PairData) != pairs ||
		len(c.BorrowingFees.V1.Pairs) != pairs || len(c.BorrowingFees.V2.PairParams) != pairs {
		return nil, decodeError(
			"gains collateral %s: fee arrays do not cover %d pairs",
			c.Symbol,
			pairs,
		)
	}
	n := numbers{venueSymbol: venueSymbol}
	if c.legacyBorrowing(i, &n) {
		return nil, n.err
	}
	borrow := n.required(
		"borrowingRatePerSecondP",
		c.BorrowingFees.V2.PairParams[i].BorrowingRatePerSecondP,
	) /
		gainsBorrowRateScale / gainsPercent
	oi := c.PairOis[i].Token
	longTokens := n.required("oiLongToken", oi.Long) / gainsTokenScale
	shortTokens := n.required("oiShortToken", oi.Short) / gainsTokenScale
	funding := gainsFunding{
		params:      c.FundingFees.PairParams[i],
		data:        c.FundingFees.PairData[i],
		longTokens:  longTokens,
		shortTokens: shortTokens,
		price:       price,
	}
	longPays, shortPays := funding.perSecond(&n, tv.LastRefreshed)
	if n.err != nil {
		return nil, n.err
	}
	perHour := carryPeriod.Seconds()
	return hourlyCarry((longPays+borrow)*perHour, (shortPays+borrow)*perHour), nil
}

func (tv gainsTradingVariables) carryCollateral() (gainsCollateral, bool) {
	for _, c := range tv.Collaterals {
		if c.Symbol == gainsCarryCollateral {
			return c, true
		}
	}
	return gainsCollateral{}, false
}

func (c gainsCollateral) legacyBorrowing(i int, n *numbers) bool {
	pair := c.BorrowingFees.V1.Pairs[i]
	if n.required("v1 feePerBlock", pair.FeePerBlock) != 0 {
		return true
	}
	if len(pair.Groups) == 0 {
		return false
	}
	gi, err := strconv.Atoi(pair.Groups[len(pair.Groups)-1].GroupIndex)
	if err != nil || gi < 0 || gi >= len(c.BorrowingFees.V1.Groups) {
		n.fail("v1 groupIndex", pair.Groups[len(pair.Groups)-1].GroupIndex)
		return true
	}
	return n.required("v1 group feePerBlock", c.BorrowingFees.V1.Groups[gi].FeePerBlock) != 0
}

type gainsFunding struct {
	params      gainsFundingParams
	data        gainsFundingData
	longTokens  float64
	shortTokens float64
	price       float64
}

func (f gainsFunding) perSecond(n *numbers, now time.Time) (longPays, shortPays float64) {
	if !f.params.FundingFeesEnabled {
		return 0, 0
	}
	rate := f.currentRate(n, now) / gainsPercent
	longMultiplier, shortMultiplier := 1.0, 1.0
	if f.params.AprMultiplierEnabled {
		switch {
		case rate < 0 && f.longTokens > 0:
			longMultiplier = math.Min(f.shortTokens/f.longTokens, gainsAprMultiplierCap)
		case rate > 0 && f.shortTokens > 0:
			shortMultiplier = math.Min(f.longTokens/f.shortTokens, gainsAprMultiplierCap)
		}
	}
	return rate * longMultiplier, -rate * shortMultiplier
}

func (f gainsFunding) currentRate(n *numbers, now time.Time) float64 {
	last := n.required("lastFundingRatePerSecondP", f.data.LastFundingRatePerSecondP) /
		gainsFundingRateScale
	lastUpdate := n.required("lastFundingUpdateTs", f.data.LastFundingUpdateTs)
	rateCap := n.required("absoluteRatePerSecondCap", f.params.AbsoluteRatePerSecondCap) /
		gainsRateCapScale
	velocity := f.velocityPerYear(n)
	if rateCap == 0 {
		return 0
	}
	elapsed := float64(now.Unix()) - lastUpdate
	if velocity == 0 || elapsed <= 0 {
		return last
	}
	target := math.Copysign(rateCap, velocity)
	secondsToCap := (target - last) * gainsSecondsPerYear / velocity
	if elapsed > secondsToCap {
		return target
	}
	return last + elapsed*velocity/gainsSecondsPerYear
}

func (f gainsFunding) velocityPerYear(n *numbers) float64 {
	skew := n.required("skewCoefficientPerYear", f.params.SkewCoefficientPerYear) / gainsSkewScale
	velocityCap := n.required("absoluteVelocityPerYearCap", f.params.AbsoluteVelocityPerYearCap) /
		gainsVelocityCapScale
	theta := n.required("thetaThresholdUsd", f.params.ThetaThresholdUsd)
	net := f.longTokens - f.shortTokens
	if net == 0 || skew == 0 || velocityCap == 0 || math.Abs(net*f.price) < theta {
		return 0
	}
	return math.Copysign(math.Min(math.Abs(net)*skew, velocityCap), net)
}
