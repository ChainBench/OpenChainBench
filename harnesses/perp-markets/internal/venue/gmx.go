package venue

import (
	"context"
	"net/http"
	"strings"

	"github.com/mobula/perp-markets/internal/snapshot"
	"github.com/mobula/perp-markets/internal/symbol"
)

const (
	gmxUSDScale    = 1e30
	gmxQuoteSuffix = "/USD"
	gmxPerpetual   = "Perpetual"
)

type GMX struct {
	client  *http.Client
	baseURL string
}

func NewGMX(client *http.Client, baseURL string) *GMX {
	return &GMX{client: client, baseURL: baseURL}
}

func (*GMX) Name() string { return "gmx" }

func (*GMX) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type gmxListedMarket struct {
	MarketTokenAddress string `json:"marketTokenAddress"`
	IsListed           bool   `json:"isListed"`
	IsSpotOnly         bool   `json:"isSpotOnly"`
}

type gmxTicker struct {
	Symbol               string `json:"symbol"`
	MarketTokenAddress   string `json:"marketTokenAddress"`
	MarkPrice            string `json:"markPrice"`
	LongInterestUsdMark  string `json:"longInterestUsdMark"`
	ShortInterestUsdMark string `json:"shortInterestUsdMark"`
	NetRateLong          string `json:"netRateLong"`
	NetRateShort         string `json:"netRateShort"`
}

type gmxPair struct {
	PoolID       string   `json:"pool_id"`
	ProductType  string   `json:"product_type"`
	TargetVolume *float64 `json:"target_volume"`
}

func (g *GMX) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var listed []gmxListedMarket
	var tickers []gmxTicker
	var pairs []gmxPair
	reads := []struct {
		path string
		out  any
	}{
		{"/markets", &listed},
		{"/markets/tickers", &tickers},
		{"/pairs", &pairs},
	}
	for _, r := range reads {
		if err := getJSON(ctx, g.client, g.baseURL+r.path, r.out); err != nil {
			return nil, err
		}
	}
	perpetual := make(map[string]bool, len(listed))
	for _, m := range listed {
		if m.IsListed && !m.IsSpotOnly {
			perpetual[strings.ToLower(m.MarketTokenAddress)] = true
		}
	}
	volumes := make(map[string]*float64, len(pairs))
	for _, p := range pairs {
		if p.ProductType != gmxPerpetual {
			continue
		}
		volumes[strings.ToLower(p.PoolID)] = nonNegative(p.TargetVolume)
	}
	markets := make([]snapshot.Market, 0, len(perpetual))
	for _, t := range tickers {
		address := strings.ToLower(t.MarketTokenAddress)
		if !perpetual[address] {
			continue
		}
		m, ok, err := g.market(t, volumes[address])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (g *GMX) market(t gmxTicker, volume *float64) (snapshot.Market, bool, error) {
	pair, _, _ := strings.Cut(t.Symbol, " ")
	index, quotedInUSD := strings.CutSuffix(pair, gmxQuoteSuffix)
	if !quotedInUSD {
		return snapshot.Market{}, false, nil
	}
	n := numbers{venueSymbol: t.Symbol}
	mark := n.required("markPrice", t.MarkPrice) / gmxUSDScale
	long := n.required("longInterestUsdMark", t.LongInterestUsdMark) / gmxUSDScale
	short := n.required("shortInterestUsdMark", t.ShortInterestUsdMark) / gmxUSDScale
	netLong := n.required("netRateLong", t.NetRateLong) / gmxUSDScale
	netShort := n.required("netRateShort", t.NetRateShort) / gmxUSDScale
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	split, err := openInterestSplit(t.Symbol, long, short)
	if err != nil {
		return snapshot.Market{}, false, err
	}
	base := symbol.Resolve(index).Symbol
	m, ok := newMarket(
		listing{venue: g.Name(), venueSymbol: t.Symbol, base: base},
		contractPrices{mark: mark},
	)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestSplit = split
	m.Volume24HUsd = volume
	m.Carry = hourlyCarry(-netLong, -netShort)
	return m, true, nil
}
