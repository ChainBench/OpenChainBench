package venue

import (
	"context"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const paradexOpenInterestSides = 2

type Paradex struct {
	client  *http.Client
	baseURL string
}

func NewParadex(client *http.Client, baseURL string) *Paradex {
	return &Paradex{client: client, baseURL: baseURL}
}

func (*Paradex) Name() string { return "paradex" }

func (*Paradex) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type paradexCatalog struct {
	Results []struct {
		Symbol             string `json:"symbol"`
		BaseCurrency       string `json:"base_currency"`
		QuoteCurrency      string `json:"quote_currency"`
		SettlementCurrency string `json:"settlement_currency"`
		AssetKind          string `json:"asset_kind"`
	} `json:"results"`
}

type paradexSummary struct {
	Symbol                 string  `json:"symbol"`
	MarkPrice              string  `json:"mark_price"`
	Bid                    string  `json:"bid"`
	Ask                    string  `json:"ask"`
	OpenInterest           string  `json:"open_interest"`
	Volume24h              string  `json:"volume_24h"`
	FundingRate            string  `json:"funding_rate"`
	FundingIntervalMinutes float64 `json:"funding_interval_minutes"`
}

func (p *Paradex) Markets(ctx context.Context) ([]snapshot.Market, error) {
	bases, err := p.perpetualBases(ctx)
	if err != nil {
		return nil, err
	}
	var summaries struct {
		Results []paradexSummary `json:"results"`
	}
	path := "/v1/markets/summary?market=ALL&asset_kind=PERP"
	if err := getJSON(ctx, p.client, p.baseURL+path, &summaries); err != nil {
		return nil, err
	}
	markets := make([]snapshot.Market, 0, len(bases))
	for _, s := range summaries.Results {
		base, listed := bases[s.Symbol]
		if !listed {
			continue
		}
		m, ok, err := p.market(listing{venue: p.Name(), venueSymbol: s.Symbol, base: base}, s)
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (p *Paradex) market(l listing, s paradexSummary) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: s.Symbol}
	prices := contractPrices{
		mark: n.required("mark_price", s.MarkPrice),
		bid:  zeroIfAbsent(n.optional("bid", s.Bid)),
		ask:  zeroIfAbsent(n.optional("ask", s.Ask)),
	}
	bothSides := n.required("open_interest", s.OpenInterest)
	volume := nonNegative(n.optional("volume_24h", s.Volume24h))
	rate := n.optional("funding_rate", s.FundingRate)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	if rate != nil && s.FundingIntervalMinutes <= 0 {
		return snapshot.Market{}, false, decodeError(
			"%s funding_interval_minutes: %v, want a positive period",
			s.Symbol, s.FundingIntervalMinutes,
		)
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	oiUsd := bothSides / paradexOpenInterestSides * prices.mark
	m.OpenInterestUsd = nonNegative(&oiUsd)
	m.Volume24HUsd = volume
	if rate != nil {
		interval := time.Duration(s.FundingIntervalMinutes * float64(time.Minute))
		m.Funding = fundingEvery(*rate, interval, time.Time{})
	}
	return m, true, nil
}

func (p *Paradex) perpetualBases(ctx context.Context) (map[string]string, error) {
	var catalog paradexCatalog
	err := getJSON(ctx, p.client, p.baseURL+"/v1/markets?asset_kind=PERP", &catalog)
	if err != nil {
		return nil, err
	}
	bases := make(map[string]string, len(catalog.Results))
	for _, c := range catalog.Results {
		if c.AssetKind == "PERP" && c.QuoteCurrency == "USD" && c.SettlementCurrency == "USDC" {
			bases[c.Symbol] = c.BaseCurrency
		}
	}
	return bases, nil
}
