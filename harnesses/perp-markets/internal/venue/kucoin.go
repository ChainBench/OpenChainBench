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
	client  *http.Client
	baseURL string
}

func NewKuCoin(client *http.Client, baseURL string) *KuCoin {
	return &KuCoin{client: client, baseURL: baseURL}
}

func (*KuCoin) Name() string { return "kucoin" }

func (*KuCoin) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type kucoinEnvelope struct {
	Code string `json:"code"`
	Msg  string `json:"msg"`
	Data any    `json:"data"`
}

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
	if err := k.get(ctx, "/api/v1/contracts/active", &contracts); err != nil {
		return nil, err
	}
	var tickers []kucoinTicker
	if err := k.get(ctx, "/api/v1/allTickers", &tickers); err != nil {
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
	intervalMs := n.optional("fundingRateGranularity", string(cmp.Or(
		c.CurrentFundingRateGranularity,
		c.FundingRateGranularity,
	)))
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
		durationOf(intervalMs, time.Millisecond),
		unixMillis(int64(zeroIfAbsent(nextMs))),
	)
	return m, true, nil
}

func (c kucoinContract) listed() bool {
	return c.Type == "FFWCSX" && c.Status == "Open" && !c.IsInverse &&
		c.QuoteCurrency == "USDT" && c.SettleCurrency == "USDT" &&
		c.MarketStage == "NORMAL" && c.AssetClass == "CRYPTO"
}

func (k *KuCoin) get(ctx context.Context, path string, data any) error {
	env := kucoinEnvelope{Data: data}
	if err := getJSON(ctx, k.client, k.baseURL+path, &env); err != nil {
		return err
	}
	if env.Code != "200000" {
		return apiError(k.Name(), path, env.Code, env.Msg)
	}
	return nil
}
