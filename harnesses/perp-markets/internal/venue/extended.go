package venue

import (
	"context"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	extendedMarketsPath     = "/api/v1/info/markets"
	extendedFundingInterval = time.Hour
)

type Extended struct {
	client  *http.Client
	baseURL string
}

func NewExtended(client *http.Client, baseURL string) *Extended {
	return &Extended{client: client, baseURL: baseURL}
}

func (*Extended) Name() string { return "extended" }

func (*Extended) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type extendedMarket struct {
	Name        string `json:"name"`
	AssetName   string `json:"assetName"`
	Type        string `json:"type"`
	Status      string `json:"status"`
	Category    string `json:"category"`
	MarketStats struct {
		DailyVolume     string `json:"dailyVolume"`
		BidPrice        string `json:"bidPrice"`
		AskPrice        string `json:"askPrice"`
		MarkPrice       string `json:"markPrice"`
		FundingRate     string `json:"fundingRate"`
		NextFundingRate int64  `json:"nextFundingRate"`
		OpenInterest    string `json:"openInterest"`
	} `json:"marketStats"`
}

type extendedMarkets struct {
	Status string           `json:"status"`
	Data   []extendedMarket `json:"data"`
}

func (e *Extended) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var resp extendedMarkets
	if err := getJSON(ctx, e.client, e.baseURL+extendedMarketsPath, &resp); err != nil {
		return nil, err
	}
	if resp.Status != "OK" {
		return nil, apiError(e.Name(), extendedMarketsPath, resp.Status, "")
	}
	markets := make([]snapshot.Market, 0, len(resp.Data))
	for _, em := range resp.Data {
		if em.Type != "PERPETUAL" || em.Status != "ACTIVE" || em.Category == "RWA" {
			continue
		}
		m, ok, err := e.market(em)
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (e *Extended) market(em extendedMarket) (snapshot.Market, bool, error) {
	s := em.MarketStats
	n := numbers{venueSymbol: em.Name}
	prices := contractPrices{
		mark: n.required("markPrice", s.MarkPrice),
		bid:  zeroIfAbsent(n.optional("bidPrice", s.BidPrice)),
		ask:  zeroIfAbsent(n.optional("askPrice", s.AskPrice)),
	}
	openInterest := nonNegative(n.optional("openInterest", s.OpenInterest))
	volume := nonNegative(n.optional("dailyVolume", s.DailyVolume))
	rate := n.optional("fundingRate", s.FundingRate)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(listing{venue: e.Name(), venueSymbol: em.Name, base: em.AssetName}, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = openInterest
	m.Volume24HUsd = volume
	if rate != nil {
		m.Funding = fundingEvery(*rate, extendedFundingInterval, unixMillis(s.NextFundingRate))
	}
	return m, true, nil
}
