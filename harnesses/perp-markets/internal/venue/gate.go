package venue

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	gateQuoteSuffix = "_USDT"
	gateFuturesPath = "/api/v4/futures/usdt"
)

type Gate struct {
	client  *http.Client
	baseURL string
}

func NewGate(client *http.Client, baseURL string) *Gate {
	return &Gate{client: client, baseURL: baseURL}
}

func (*Gate) Name() string { return "gate" }

func (*Gate) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type gateContract struct {
	Name             string      `json:"name"`
	Status           string      `json:"status"`
	InDelisting      bool        `json:"in_delisting"`
	IsPreMarket      bool        `json:"is_pre_market"`
	ContractType     string      `json:"contract_type"`
	MarkPrice        string      `json:"mark_price"`
	QuantoMultiplier string      `json:"quanto_multiplier"`
	PositionSize     json.Number `json:"position_size"`
	FundingRate      string      `json:"funding_rate"`
	FundingInterval  json.Number `json:"funding_interval"`
	FundingNextApply json.Number `json:"funding_next_apply"`
}

type gateTicker struct {
	Contract       string `json:"contract"`
	HighestBid     string `json:"highest_bid"`
	LowestAsk      string `json:"lowest_ask"`
	Volume24hQuote string `json:"volume_24h_quote"`
}

func (g *Gate) Markets(ctx context.Context) ([]snapshot.Market, error) {
	futures := g.baseURL + gateFuturesPath
	var contracts []gateContract
	if err := getJSON(ctx, g.client, futures+"/contracts", &contracts); err != nil {
		return nil, err
	}
	var tickers []gateTicker
	if err := getJSON(ctx, g.client, futures+"/tickers", &tickers); err != nil {
		return nil, err
	}
	byContract := indexBy(tickers, func(t gateTicker) string { return t.Contract })
	markets := make([]snapshot.Market, 0, len(contracts))
	for _, c := range contracts {
		base, listed := c.perpetualBase()
		if !listed {
			continue
		}
		l := listing{venue: g.Name(), venueSymbol: c.Name, base: base}
		m, ok, err := gateMarket(l, c, byContract[c.Name])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func gateMarket(l listing, c gateContract, t gateTicker) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: c.Name}
	prices := contractPrices{
		mark: n.required("mark_price", c.MarkPrice),
		bid:  zeroIfAbsent(n.optional("highest_bid", t.HighestBid)),
		ask:  zeroIfAbsent(n.optional("lowest_ask", t.LowestAsk)),
	}
	longContracts := n.optional("position_size", string(c.PositionSize))
	multiplier := n.optional("quanto_multiplier", c.QuantoMultiplier)
	volume := nonNegative(n.optional("volume_24h_quote", t.Volume24hQuote))
	rate := n.optional("funding_rate", c.FundingRate)
	intervalSeconds := n.optional("funding_interval", string(c.FundingInterval))
	nextSeconds := n.optional("funding_next_apply", string(c.FundingNextApply))
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = nonNegative(product(longContracts, multiplier, &prices.mark))
	m.Volume24HUsd = volume
	m.Funding = fundingWhenKnown(
		rate,
		durationOf(intervalSeconds, time.Second),
		unixMillis(int64(zeroIfAbsent(nextSeconds))*1000),
	)
	return m, true, nil
}

func (c gateContract) perpetualBase() (string, bool) {
	if c.Status != "trading" || c.InDelisting || c.IsPreMarket || c.ContractType != "" {
		return "", false
	}
	return strings.CutSuffix(c.Name, gateQuoteSuffix)
}
