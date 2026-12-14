package venue

import (
	"context"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const backpackOpenInterestSides = 2

type Backpack struct {
	client  *http.Client
	baseURL string
}

func NewBackpack(client *http.Client, baseURL string) *Backpack {
	return &Backpack{client: client, baseURL: baseURL}
}

func (*Backpack) Name() string { return "backpack" }

func (*Backpack) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type backpackMarket struct {
	Symbol          string `json:"symbol"`
	BaseSymbol      string `json:"baseSymbol"`
	QuoteSymbol     string `json:"quoteSymbol"`
	MarketType      string `json:"marketType"`
	OrderBookState  string `json:"orderBookState"`
	RwaMarketType   string `json:"rwaMarketType"`
	FundingInterval int64  `json:"fundingInterval"`
}

func (m backpackMarket) tradeablePerp() bool {
	return m.MarketType == "PERP" && m.OrderBookState == "Open" && m.QuoteSymbol == "USDC" &&
		m.RwaMarketType == ""
}

type backpackMarkPrice struct {
	Symbol               string `json:"symbol"`
	MarkPrice            string `json:"markPrice"`
	FundingRate          string `json:"fundingRate"`
	NextFundingTimestamp int64  `json:"nextFundingTimestamp"`
}

type backpackTicker struct {
	Symbol      string `json:"symbol"`
	QuoteVolume string `json:"quoteVolume"`
}

type backpackOpenInterest struct {
	Symbol       string `json:"symbol"`
	OpenInterest string `json:"openInterest"`
}

type backpackBoard struct {
	markets       []backpackMarket
	marks         []backpackMarkPrice
	tickers       []backpackTicker
	openInterests []backpackOpenInterest
}

func (b *Backpack) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var board backpackBoard
	err := getEach(ctx, plainGet(b.client, b.baseURL), []read{
		{"/api/v1/markets?marketType=PERP", &board.markets},
		{"/api/v1/markPrices", &board.marks},
		{"/api/v1/tickers?marketType=PERP", &board.tickers},
		{"/api/v1/openInterest?marketType=PERP", &board.openInterests},
	})
	if err != nil {
		return nil, err
	}
	return board.rows(b.Name())
}

func (board backpackBoard) rows(venue string) ([]snapshot.Market, error) {
	perps := make(map[string]backpackMarket, len(board.markets))
	for _, m := range board.markets {
		if m.tradeablePerp() {
			perps[m.Symbol] = m
		}
	}
	volumes := make(map[string]string, len(board.tickers))
	for _, t := range board.tickers {
		volumes[t.Symbol] = t.QuoteVolume
	}
	openInterests := make(map[string]string, len(board.openInterests))
	for _, oi := range board.openInterests {
		openInterests[oi.Symbol] = oi.OpenInterest
	}
	markets := make([]snapshot.Market, 0, len(perps))
	for _, p := range board.marks {
		perp, listed := perps[p.Symbol]
		if !listed {
			continue
		}
		n := numbers{venueSymbol: p.Symbol}
		mark := n.required("markPrice", p.MarkPrice)
		rate := n.optional("fundingRate", p.FundingRate)
		bothSides := n.optional("openInterest", openInterests[p.Symbol])
		volume := nonNegative(n.optional("quoteVolume", volumes[p.Symbol]))
		if n.err != nil {
			return nil, n.err
		}
		l := listing{venue: venue, venueSymbol: p.Symbol, base: perp.BaseSymbol}
		m, ok := newMarket(l, contractPrices{mark: mark})
		if !ok {
			continue
		}
		if bothSidesUsd := usdOf(bothSides, mark); bothSidesUsd != nil {
			oneSide := *bothSidesUsd / backpackOpenInterestSides
			m.OpenInterestUsd = &oneSide
		}
		m.Volume24HUsd = volume
		interval := time.Duration(perp.FundingInterval) * time.Millisecond
		if rate != nil && interval > 0 {
			m.Funding = fundingEvery(*rate, interval, unixMillis(p.NextFundingTimestamp))
		}
		markets = append(markets, m)
	}
	return markets, nil
}
