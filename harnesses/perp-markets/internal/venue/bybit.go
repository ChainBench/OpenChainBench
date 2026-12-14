package venue

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	bybitInstrumentPageLimit = "1000"
	bybitMaxInstrumentPages  = 10
	bybitRetTooManyVisits    = 10006
	bybitRetIPRateLimit      = 10018
)

func bybitRateLimited(retCode int) bool {
	switch retCode {
	case bybitRetTooManyVisits, bybitRetIPRateLimit:
		return true
	default:
		return false
	}
}

func bybitCrypto(symbolType string) bool {
	switch symbolType {
	case "", "innovation":
		return true
	default:
		return false
	}
}

type Bybit struct {
	client  *http.Client
	baseURL string
}

func NewBybit(client *http.Client, baseURL string) *Bybit {
	return &Bybit{client: client, baseURL: baseURL}
}

func (*Bybit) Name() string { return "bybit" }

func (*Bybit) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type bybitEnvelope struct {
	RetCode int    `json:"retCode"`
	RetMsg  string `json:"retMsg"`
	Result  any    `json:"result"`
}

type bybitInstrumentPage struct {
	List []struct {
		Symbol       string  `json:"symbol"`
		BaseCoin     string  `json:"baseCoin"`
		QuoteCoin    string  `json:"quoteCoin"`
		ContractType string  `json:"contractType"`
		Status       string  `json:"status"`
		SymbolType   *string `json:"symbolType"`
	} `json:"list"`
	NextPageCursor string `json:"nextPageCursor"`
}

type bybitTicker struct {
	Symbol                  string `json:"symbol"`
	MarkPrice               string `json:"markPrice"`
	Bid1Price               string `json:"bid1Price"`
	Ask1Price               string `json:"ask1Price"`
	SingleOpenInterestValue string `json:"singleOpenInterestValue"`
	Turnover24h             string `json:"turnover24h"`
	FundingRate             string `json:"fundingRate"`
	FundingIntervalHour     string `json:"fundingIntervalHour"`
	NextFundingTime         string `json:"nextFundingTime"`
}

type bybitTickers struct {
	List []bybitTicker `json:"list"`
}

func (b *Bybit) Markets(ctx context.Context) ([]snapshot.Market, error) {
	bases, err := b.perpetualBases(ctx)
	if err != nil {
		return nil, err
	}
	var tickers bybitTickers
	if err := b.get(ctx, "/v5/market/tickers?category=linear", &tickers); err != nil {
		return nil, err
	}
	markets := make([]snapshot.Market, 0, len(bases))
	for _, t := range tickers.List {
		base, listed := bases[t.Symbol]
		if !listed {
			continue
		}
		m, ok, err := b.market(listing{venue: b.Name(), venueSymbol: t.Symbol, base: base}, t)
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (b *Bybit) market(l listing, t bybitTicker) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: t.Symbol}
	prices := contractPrices{
		mark: n.required("markPrice", t.MarkPrice),
		bid:  zeroIfAbsent(n.optional("bid1Price", t.Bid1Price)),
		ask:  zeroIfAbsent(n.optional("ask1Price", t.Ask1Price)),
	}
	openInterest := nonNegative(n.optional("singleOpenInterestValue", t.SingleOpenInterestValue))
	volume := nonNegative(n.optional("turnover24h", t.Turnover24h))
	rate := n.optional("fundingRate", t.FundingRate)
	intervalHours := n.optional("fundingIntervalHour", t.FundingIntervalHour)
	nextMs := n.optional("nextFundingTime", t.NextFundingTime)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = openInterest
	m.Volume24HUsd = volume
	if rate != nil && intervalHours != nil && *intervalHours > 0 {
		interval := time.Duration(*intervalHours * float64(time.Hour))
		m.Funding = fundingEvery(*rate, interval, unixMillis(int64(zeroIfAbsent(nextMs))))
	}
	return m, true, nil
}

func (b *Bybit) perpetualBases(ctx context.Context) (map[string]string, error) {
	bases := make(map[string]string)
	cursor := ""
	for range bybitMaxInstrumentPages {
		q := url.Values{"category": {"linear"}, "limit": {bybitInstrumentPageLimit}}
		if cursor != "" {
			q.Set("cursor", cursor)
		}
		var page bybitInstrumentPage
		if err := b.get(ctx, "/v5/market/instruments-info?"+q.Encode(), &page); err != nil {
			return nil, err
		}
		for _, s := range page.List {
			if s.SymbolType == nil {
				return nil, decodeError("bybit instruments: %s has no symbolType", s.Symbol)
			}
			if s.ContractType == "LinearPerpetual" && s.QuoteCoin == "USDT" &&
				s.Status == "Trading" && bybitCrypto(*s.SymbolType) {
				bases[s.Symbol] = s.BaseCoin
			}
		}
		if page.NextPageCursor == "" || page.NextPageCursor == cursor {
			return bases, nil
		}
		cursor = page.NextPageCursor
	}
	return nil, decodeError("bybit instruments: more than %d pages", bybitMaxInstrumentPages)
}

func (b *Bybit) get(ctx context.Context, path string, result any) error {
	env := bybitEnvelope{Result: result}
	if err := getJSON(ctx, b.client, b.baseURL+path, &env); err != nil {
		return err
	}
	if env.RetCode != 0 {
		code := strconv.Itoa(env.RetCode)
		if bybitRateLimited(env.RetCode) {
			return rateLimitError(b.Name(), path, code, env.RetMsg)
		}
		return apiError(b.Name(), path, code, env.RetMsg)
	}
	return nil
}
