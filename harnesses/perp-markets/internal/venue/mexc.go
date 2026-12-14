package venue

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	mexcPerpetual     = 1
	mexcEnabled       = 0
	mexcCryptoType    = 1
	mexcStockSuffix   = "STOCK_USDT"
	mexcRateLimitCode = 510
	mexcTradFiZone    = "mc-trade-zone-tradfi"
	mexcForexZone     = "mc-trade-zone-Forex"
)

type MEXC struct {
	client  *http.Client
	baseURL string
}

func NewMEXC(client *http.Client, baseURL string) *MEXC {
	return &MEXC{client: client, baseURL: baseURL}
}

func (*MEXC) Name() string { return "mexc" }

func (*MEXC) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type mexcEnvelope struct {
	Success bool   `json:"success"`
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data"`
}

type mexcContract struct {
	Symbol       string      `json:"symbol"`
	BaseCoin     string      `json:"baseCoin"`
	QuoteCoin    string      `json:"quoteCoin"`
	SettleCoin   string      `json:"settleCoin"`
	FutureType   int         `json:"futureType"`
	State        int         `json:"state"`
	Type         int         `json:"type"`
	IsHidden     bool        `json:"isHidden"`
	PreMarket    bool        `json:"preMarket"`
	ContractSize json.Number `json:"contractSize"`
	ConceptPlate []string    `json:"conceptPlate"`
	BaseCoinID   string      `json:"baseCoinId"`
}

type mexcTicker struct {
	Symbol    string      `json:"symbol"`
	FairPrice json.Number `json:"fairPrice"`
	Bid1      json.Number `json:"bid1"`
	Ask1      json.Number `json:"ask1"`
	HoldVol   json.Number `json:"holdVol"`
	Amount24  json.Number `json:"amount24"`
}

type mexcFunding struct {
	Symbol         string      `json:"symbol"`
	FundingRate    json.Number `json:"fundingRate"`
	CollectCycle   json.Number `json:"collectCycle"`
	NextSettleTime json.Number `json:"nextSettleTime"`
}

type mexcBoard struct {
	contracts []mexcContract
	tickers   []mexcTicker
	funding   []mexcFunding
}

func (mx *MEXC) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var board mexcBoard
	if err := getLists(ctx, mx.get,
		list("/api/v1/contract/detail", &board.contracts),
		list("/api/v1/contract/ticker", &board.tickers),
		list("/api/v1/contract/funding_rate", &board.funding),
	); err != nil {
		return nil, err
	}
	return board.markets(mx.Name())
}

func (board mexcBoard) markets(venue string) ([]snapshot.Market, error) {
	contracts := make(map[string]mexcContract, len(board.contracts))
	for _, c := range board.contracts {
		if c.listed() {
			contracts[c.Symbol] = c
		}
	}
	funding := indexBy(board.funding, func(f mexcFunding) string { return f.Symbol })
	markets := make([]snapshot.Market, 0, len(contracts))
	for _, t := range board.tickers {
		c, listed := contracts[t.Symbol]
		if !listed {
			continue
		}
		l := listing{venue: venue, venueSymbol: t.Symbol, base: c.BaseCoin}
		m, ok, err := mexcMarket(l, c, t, funding[t.Symbol])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func mexcMarket(
	l listing,
	c mexcContract,
	t mexcTicker,
	f mexcFunding,
) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: t.Symbol}
	prices := contractPrices{
		mark: n.required("fairPrice", string(t.FairPrice)),
		bid:  zeroIfAbsent(n.optional("bid1", string(t.Bid1))),
		ask:  zeroIfAbsent(n.optional("ask1", string(t.Ask1))),
	}
	held := n.optional("holdVol", string(t.HoldVol))
	size := n.optional("contractSize", string(c.ContractSize))
	volume := nonNegative(n.optional("amount24", string(t.Amount24)))
	rate := n.optional("fundingRate", string(f.FundingRate))
	intervalHours := n.optional("collectCycle", string(f.CollectCycle))
	nextMs := n.optional("nextSettleTime", string(f.NextSettleTime))
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = nonNegative(product(held, size, &prices.mark))
	m.Volume24HUsd = volume
	m.Funding = fundingWhenKnown(
		rate,
		durationOf(intervalHours, time.Hour),
		unixMillis(int64(zeroIfAbsent(nextMs))),
	)
	return m, true, nil
}

func (c mexcContract) listed() bool {
	return c.QuoteCoin == "USDT" && c.SettleCoin == "USDT" && c.FutureType == mexcPerpetual &&
		c.State == mexcEnabled && c.Type == mexcCryptoType && !c.IsHidden && !c.PreMarket &&
		!strings.HasSuffix(c.Symbol, mexcStockSuffix) && !c.offChainAsset()
}

func (c mexcContract) offChainAsset() bool {
	if slices.Contains(c.ConceptPlate, mexcForexZone) {
		return true
	}
	return slices.Contains(c.ConceptPlate, mexcTradFiZone) && c.BaseCoinID == ""
}

func (mx *MEXC) get(ctx context.Context, path string, data any) error {
	env := mexcEnvelope{Data: data}
	if err := getJSON(ctx, mx.client, mx.baseURL+path, &env); err != nil {
		return err
	}
	if env.Success {
		return nil
	}
	code := strconv.Itoa(env.Code)
	if env.Code == mexcRateLimitCode {
		return rateLimitError(mx.Name(), path, code, env.Message)
	}
	return apiError(mx.Name(), path, code, env.Message)
}
