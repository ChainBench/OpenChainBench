package venue

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	lighterFundingInterval            = time.Hour
	lighterFundingFeedPeriods         = 8
	lighterPrelaunchPremiumMultiplier = 1
)

type Lighter struct {
	client  *http.Client
	baseURL string
}

func NewLighter(client *http.Client, baseURL string) *Lighter {
	return &Lighter{client: client, baseURL: baseURL}
}

func (*Lighter) Name() string { return "lighter" }

func (*Lighter) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type lighterMarket struct {
	Symbol                   string      `json:"symbol"`
	MarketID                 int         `json:"market_id"`
	MarketType               string      `json:"market_type"`
	Status                   string      `json:"status"`
	MarkPrice                string      `json:"mark_price"`
	OpenInterest             json.Number `json:"open_interest"`
	DailyQuoteTokenVolume    json.Number `json:"daily_quote_token_volume"`
	FundingPremiumMultiplier int         `json:"funding_premium_multiplier"`
	MarketConfig             struct {
		ForceReduceOnly bool `json:"force_reduce_only"`
	} `json:"market_config"`
}

func (lm lighterMarket) tradeable() bool {
	return lm.MarketType == "perp" && lm.Status == "active" && !lm.MarketConfig.ForceReduceOnly &&
		lm.FundingPremiumMultiplier != lighterPrelaunchPremiumMultiplier
}

type lighterFundingRates struct {
	FundingRates []struct {
		MarketID int         `json:"market_id"`
		Exchange string      `json:"exchange"`
		Rate     json.Number `json:"rate"`
	} `json:"funding_rates"`
}

func (l *Lighter) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var details struct {
		OrderBookDetails []lighterMarket `json:"order_book_details"`
	}
	if err := getJSON(ctx, l.client, l.baseURL+"/api/v1/orderBookDetails", &details); err != nil {
		return nil, err
	}
	var funding lighterFundingRates
	if err := getJSON(ctx, l.client, l.baseURL+"/api/v1/funding-rates", &funding); err != nil {
		return nil, err
	}
	rates := make(map[int]json.Number, len(funding.FundingRates))
	for _, f := range funding.FundingRates {
		if f.Exchange == l.Name() {
			rates[f.MarketID] = f.Rate
		}
	}
	markets := make([]snapshot.Market, 0, len(details.OrderBookDetails))
	for _, lm := range details.OrderBookDetails {
		if !lm.tradeable() {
			continue
		}
		m, ok, err := l.market(lm, rates[lm.MarketID])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (l *Lighter) market(lm lighterMarket, feedRate json.Number) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: lm.Symbol}
	mark := n.required("mark_price", lm.MarkPrice)
	openInterest := n.required("open_interest", lm.OpenInterest.String())
	volume := nonNegative(n.optional("daily_quote_token_volume", lm.DailyQuoteTokenVolume.String()))
	eightHourRate := n.optional("rate", feedRate.String())
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(
		listing{venue: l.Name(), venueSymbol: lm.Symbol, base: lm.Symbol},
		contractPrices{mark: mark},
	)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	oiUsd := openInterest * mark
	m.OpenInterestUsd = nonNegative(&oiUsd)
	m.Volume24HUsd = volume
	if eightHourRate != nil {
		hourly := *eightHourRate / lighterFundingFeedPeriods
		m.Funding = fundingEvery(hourly, lighterFundingInterval, time.Time{})
	}
	return m, true, nil
}
