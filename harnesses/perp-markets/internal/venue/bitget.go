package venue

import (
	"context"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const bitgetProductQuery = "?productType=USDT-FUTURES"

type Bitget struct {
	api codedAPI
}

func NewBitget(client *http.Client, baseURL string) *Bitget {
	return &Bitget{api: codedAPI{
		venue:         "bitget",
		client:        client,
		baseURL:       baseURL,
		okCode:        "00000",
		rateLimitCode: "429",
	}}
}

func (b *Bitget) Name() string { return b.api.venue }

func (*Bitget) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type bitgetContract struct {
	Symbol       string `json:"symbol"`
	BaseCoin     string `json:"baseCoin"`
	QuoteCoin    string `json:"quoteCoin"`
	SymbolType   string `json:"symbolType"`
	SymbolStatus string `json:"symbolStatus"`
	IsRwa        string `json:"isRwa"`
}

type bitgetTicker struct {
	Symbol        string `json:"symbol"`
	MarkPrice     string `json:"markPrice"`
	BidPr         string `json:"bidPr"`
	AskPr         string `json:"askPr"`
	HoldingAmount string `json:"holdingAmount"`
	UsdtVolume    string `json:"usdtVolume"`
}

type bitgetFunding struct {
	Symbol              string `json:"symbol"`
	FundingRate         string `json:"fundingRate"`
	FundingRateInterval string `json:"fundingRateInterval"`
	NextUpdate          string `json:"nextUpdate"`
}

type bitgetBoard struct {
	contracts []bitgetContract
	tickers   []bitgetTicker
	funding   []bitgetFunding
}

func (b *Bitget) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var board bitgetBoard
	if err := getEach(ctx, b.api.get, []read{
		{"/api/v2/mix/market/contracts" + bitgetProductQuery, &board.contracts},
		{"/api/v2/mix/market/tickers" + bitgetProductQuery, &board.tickers},
		{"/api/v2/mix/market/current-fund-rate" + bitgetProductQuery, &board.funding},
	}); err != nil {
		return nil, err
	}
	return board.markets(b.Name())
}

func (board bitgetBoard) markets(venue string) ([]snapshot.Market, error) {
	bases := board.perpetualBases()
	funding := indexBy(board.funding, func(f bitgetFunding) string { return f.Symbol })
	markets := make([]snapshot.Market, 0, len(bases))
	for _, t := range board.tickers {
		base, listed := bases[t.Symbol]
		if !listed {
			continue
		}
		l := listing{venue: venue, venueSymbol: t.Symbol, base: base}
		m, ok, err := bitgetMarket(l, t, funding[t.Symbol])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func bitgetMarket(l listing, t bitgetTicker, f bitgetFunding) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: t.Symbol}
	prices := contractPrices{
		mark: n.required("markPrice", t.MarkPrice),
		bid:  zeroIfAbsent(n.optional("bidPr", t.BidPr)),
		ask:  zeroIfAbsent(n.optional("askPr", t.AskPr)),
	}
	holding := n.optional("holdingAmount", t.HoldingAmount)
	volume := nonNegative(n.optional("usdtVolume", t.UsdtVolume))
	rate := n.optional("fundingRate", f.FundingRate)
	intervalHours := n.optional("fundingRateInterval", f.FundingRateInterval)
	nextMs := n.optional("nextUpdate", f.NextUpdate)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = nonNegative(product(holding, &prices.mark))
	m.Volume24HUsd = volume
	m.Funding = fundingWhenKnown(
		rate,
		durationOf(intervalHours, time.Hour),
		unixMillis(int64(zeroIfAbsent(nextMs))),
	)
	return m, true, nil
}

func (board bitgetBoard) perpetualBases() map[string]string {
	bases := make(map[string]string)
	for _, c := range board.contracts {
		if c.SymbolType == "perpetual" && c.QuoteCoin == "USDT" && c.SymbolStatus == "normal" &&
			c.IsRwa == "NO" {
			bases[c.Symbol] = c.BaseCoin
		}
	}
	return bases
}
