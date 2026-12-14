package venue

import (
	"context"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const binanceDefaultFundingInterval = 8 * time.Hour

type Binance struct {
	client  *http.Client
	baseURL string
}

func NewBinance(client *http.Client, baseURL string) *Binance {
	return &Binance{client: client, baseURL: baseURL}
}

func (*Binance) Name() string { return "binance" }

func (*Binance) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type binanceExchangeInfo struct {
	Symbols []binanceSymbol `json:"symbols"`
}

type binanceSymbol struct {
	Symbol            string   `json:"symbol"`
	BaseAsset         string   `json:"baseAsset"`
	QuoteAsset        string   `json:"quoteAsset"`
	ContractType      string   `json:"contractType"`
	Status            string   `json:"status"`
	UnderlyingSubType []string `json:"underlyingSubType"`
}

func (s binanceSymbol) usdtPerpetual() bool {
	return s.ContractType == "PERPETUAL" && s.QuoteAsset == "USDT" && s.Status == "TRADING"
}

type binancePremium struct {
	Symbol          string `json:"symbol"`
	MarkPrice       string `json:"markPrice"`
	LastFundingRate string `json:"lastFundingRate"`
	NextFundingTime int64  `json:"nextFundingTime"`
}

type binanceFundingInfo struct {
	Symbol               string `json:"symbol"`
	FundingIntervalHours int    `json:"fundingIntervalHours"`
}

type binanceTicker struct {
	Symbol      string `json:"symbol"`
	QuoteVolume string `json:"quoteVolume"`
}

type binanceBook struct {
	Symbol   string `json:"symbol"`
	BidPrice string `json:"bidPrice"`
	AskPrice string `json:"askPrice"`
}

type binanceBoard struct {
	info     binanceExchangeInfo
	premiums []binancePremium
	funding  []binanceFundingInfo
	tickers  []binanceTicker
	books    []binanceBook
}

func (b *Binance) Markets(ctx context.Context) ([]snapshot.Market, error) {
	board, err := fetchBinanceBoard(ctx, b.client, b.baseURL)
	if err != nil {
		return nil, err
	}
	return board.markets(b.Name(), binanceSymbol.usdtPerpetual)
}

func fetchBinanceBoard(
	ctx context.Context,
	client *http.Client,
	baseURL string,
) (binanceBoard, error) {
	var board binanceBoard
	reads := []struct {
		path string
		out  any
	}{
		{"/fapi/v1/exchangeInfo", &board.info},
		{"/fapi/v1/premiumIndex", &board.premiums},
		{"/fapi/v1/fundingInfo", &board.funding},
		{"/fapi/v1/ticker/24hr", &board.tickers},
		{"/fapi/v1/ticker/bookTicker", &board.books},
	}
	for _, r := range reads {
		if err := getJSON(ctx, client, baseURL+r.path, r.out); err != nil {
			return binanceBoard{}, err
		}
	}
	return board, nil
}

func (board binanceBoard) markets(
	venue string,
	listed func(binanceSymbol) bool,
) ([]snapshot.Market, error) {
	bases := board.bases(listed)
	intervals := make(map[string]time.Duration, len(board.funding))
	for _, f := range board.funding {
		if f.FundingIntervalHours > 0 {
			intervals[f.Symbol] = time.Duration(f.FundingIntervalHours) * time.Hour
		}
	}
	volumes := make(map[string]string, len(board.tickers))
	for _, t := range board.tickers {
		volumes[t.Symbol] = t.QuoteVolume
	}
	books := make(map[string]binanceBook, len(board.books))
	for _, bk := range board.books {
		books[bk.Symbol] = bk
	}
	markets := make([]snapshot.Market, 0, len(bases))
	for _, p := range board.premiums {
		base, listed := bases[p.Symbol]
		if !listed {
			continue
		}
		n := numbers{venueSymbol: p.Symbol}
		book := books[p.Symbol]
		prices := contractPrices{
			mark: n.required("markPrice", p.MarkPrice),
			bid:  zeroIfAbsent(n.optional("bidPrice", book.BidPrice)),
			ask:  zeroIfAbsent(n.optional("askPrice", book.AskPrice)),
		}
		rate := n.optional("lastFundingRate", p.LastFundingRate)
		volume := nonNegative(n.optional("quoteVolume", volumes[p.Symbol]))
		if n.err != nil {
			return nil, n.err
		}
		m, ok := newMarket(listing{venue: venue, venueSymbol: p.Symbol, base: base}, prices)
		if !ok {
			continue
		}
		m.Volume24HUsd = volume
		if rate != nil {
			interval := intervals[p.Symbol]
			if interval == 0 {
				interval = binanceDefaultFundingInterval
			}
			m.Funding = fundingEvery(*rate, interval, unixMillis(p.NextFundingTime))
		}
		markets = append(markets, m)
	}
	return markets, nil
}

func (board binanceBoard) bases(listed func(binanceSymbol) bool) map[string]string {
	bases := make(map[string]string)
	for _, s := range board.info.Symbols {
		if listed(s) {
			bases[s.Symbol] = s.BaseAsset
		}
	}
	return bases
}

func zeroIfAbsent(v *float64) float64 {
	if v == nil {
		return 0
	}
	return *v
}
