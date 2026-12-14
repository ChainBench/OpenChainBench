package venue

import (
	"cmp"
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const kucoinSidesPerTrade = 2

type KuCoin struct {
	api codedAPI
}

func NewKuCoin(client *http.Client, baseURL string) *KuCoin {
	return &KuCoin{api: codedAPI{
		venue:         "kucoin",
		client:        client,
		baseURL:       baseURL,
		okCode:        "200000",
		rateLimitCode: "429000",
	}}
}

func (k *KuCoin) Name() string { return k.api.venue }

func (*KuCoin) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type kucoinContract struct {
	Symbol                        string      `json:"symbol"`
	Type                          string      `json:"type"`
	Status                        string      `json:"status"`
	BaseCurrency                  string      `json:"baseCurrency"`
	QuoteCurrency                 string      `json:"quoteCurrency"`
	SettleCurrency                string      `json:"settleCurrency"`
	IsInverse                     bool        `json:"isInverse"`
	MarketStage                   string      `json:"marketStage"`
	AssetClass                    string      `json:"assetClass"`
	Multiplier                    json.Number `json:"multiplier"`
	MarkPrice                     json.Number `json:"markPrice"`
	OpenInterest                  string      `json:"openInterest"`
	TurnoverOf24h                 json.Number `json:"turnoverOf24h"`
	FundingFeeRate                json.Number `json:"fundingFeeRate"`
	CurrentFundingRateGranularity json.Number `json:"currentFundingRateGranularity"`
	FundingRateGranularity        json.Number `json:"fundingRateGranularity"`
	NextFundingRateDateTime       json.Number `json:"nextFundingRateDateTime"`
}

type kucoinTicker struct {
	Symbol       string `json:"symbol"`
	BestBidPrice string `json:"bestBidPrice"`
	BestAskPrice string `json:"bestAskPrice"`
}

func (k *KuCoin) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var contracts []kucoinContract
	var tickers []kucoinTicker
	if err := getLists(ctx, k.api.get,
		list("/api/v1/contracts/active", &contracts),
		list("/api/v1/allTickers", &tickers),
	); err != nil {
		return nil, err
	}
	books := indexBy(tickers, func(t kucoinTicker) string { return t.Symbol })
	markets := make([]snapshot.Market, 0, len(contracts))
	for _, c := range contracts {
		if !c.listed() {
			continue
		}
		l := listing{venue: k.Name(), venueSymbol: c.Symbol, base: c.BaseCurrency}
		m, ok, err := kucoinMarket(l, c, books[c.Symbol])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func kucoinMarket(l listing, c kucoinContract, t kucoinTicker) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: c.Symbol}
	prices := contractPrices{
		mark: n.required("markPrice", string(c.MarkPrice)),
		bid:  zeroIfAbsent(n.optional("bestBidPrice", t.BestBidPrice)),
		ask:  zeroIfAbsent(n.optional("bestAskPrice", t.BestAskPrice)),
	}
	lots := n.optional("openInterest", c.OpenInterest)
	multiplier := n.optional("multiplier", string(c.Multiplier))
	turnover := n.optional("turnoverOf24h", string(c.TurnoverOf24h))
	rate := n.optional("fundingFeeRate", string(c.FundingFeeRate))
	currentMs := n.optional(
		"currentFundingRateGranularity",
		string(c.CurrentFundingRateGranularity),
	)
	configuredMs := n.optional("fundingRateGranularity", string(c.FundingRateGranularity))
	nextMs := n.optional("nextFundingRateDateTime", string(c.NextFundingRateDateTime))
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = nonNegative(product(lots, multiplier, &prices.mark))
	if turnover != nil {
		oneSided := *turnover / kucoinSidesPerTrade
		m.Volume24HUsd = nonNegative(&oneSided)
	}
	m.Funding = fundingWhenKnown(
		rate,
		durationOf(cmp.Or(currentMs, configuredMs), time.Millisecond),
		unixMillis(int64(zeroIfAbsent(nextMs))),
	)
	return m, true, nil
}

func (c kucoinContract) listed() bool {
	return c.Type == "FFWCSX" && c.Status == "Open" && !c.IsInverse &&
		c.QuoteCurrency == "USDT" && c.SettleCurrency == "USDT" &&
		c.MarketStage == "NORMAL" && c.AssetClass == "CRYPTO"
}
