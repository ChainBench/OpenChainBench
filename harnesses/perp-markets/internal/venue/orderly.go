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
	orderlyFuturesPath = "/v1/public/futures"
	orderlyInfoPath    = "/v1/public/info"
)

type Orderly struct {
	client  *http.Client
	baseURL string
}

func NewOrderly(client *http.Client, baseURL string) *Orderly {
	return &Orderly{client: client, baseURL: baseURL}
}

func (*Orderly) Name() string { return "orderly" }

func (*Orderly) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type orderlyRows[T any] struct {
	Success bool `json:"success"`
	Data    struct {
		Rows []T `json:"rows"`
	} `json:"data"`
}

type orderlyFuture struct {
	Symbol          string      `json:"symbol"`
	BrokerID        string      `json:"broker_id"`
	Status          string      `json:"status"`
	IsPreTGE        bool        `json:"is_pretge"`
	MarkPrice       json.Number `json:"mark_price"`
	EstFundingRate  json.Number `json:"est_funding_rate"`
	NextFundingTime int64       `json:"next_funding_time"`
	OpenInterest    json.Number `json:"open_interest"`
	Amount24h       json.Number `json:"24h_amount"`
}

type orderlyInfo struct {
	Symbol        string      `json:"symbol"`
	FundingPeriod json.Number `json:"funding_period"`
}

func (o *Orderly) Markets(ctx context.Context) ([]snapshot.Market, error) {
	futures, err := orderlyRead[orderlyFuture](ctx, o, orderlyFuturesPath)
	if err != nil {
		return nil, err
	}
	info, err := orderlyRead[orderlyInfo](ctx, o, orderlyInfoPath)
	if err != nil {
		return nil, err
	}
	periods, err := fundingPeriods(info)
	if err != nil {
		return nil, err
	}
	markets := make([]snapshot.Market, 0, len(futures))
	for _, f := range futures {
		base, listed := orderlyBase(f)
		if !listed {
			continue
		}
		l := listing{venue: o.Name(), venueSymbol: f.Symbol, base: base}
		m, ok, err := o.market(l, f, periods[f.Symbol])
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func orderlyRead[T any](ctx context.Context, o *Orderly, path string) ([]T, error) {
	var resp orderlyRows[T]
	if err := getJSON(ctx, o.client, o.baseURL+path, &resp); err != nil {
		return nil, err
	}
	if !resp.Success {
		return nil, apiError(o.Name(), path, "success=false", "")
	}
	return resp.Data.Rows, nil
}

func orderlyBase(f orderlyFuture) (string, bool) {
	if f.BrokerID != "" || f.Status != "ACTIVE" || f.IsPreTGE {
		return "", false
	}
	pair, perp := strings.CutPrefix(f.Symbol, "PERP_")
	base, usdc := strings.CutSuffix(pair, "_USDC")
	if !perp || !usdc || base == "" {
		return "", false
	}
	return base, true
}

func fundingPeriods(rows []orderlyInfo) (map[string]time.Duration, error) {
	periods := make(map[string]time.Duration, len(rows))
	for _, r := range rows {
		n := numbers{venueSymbol: r.Symbol}
		hours := n.optional("funding_period", r.FundingPeriod.String())
		if n.err != nil {
			return nil, n.err
		}
		if hours != nil && *hours > 0 {
			periods[r.Symbol] = time.Duration(*hours * float64(time.Hour))
		}
	}
	return periods, nil
}

func (o *Orderly) market(
	l listing,
	f orderlyFuture,
	period time.Duration,
) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: f.Symbol}
	mark := n.required("mark_price", f.MarkPrice.String())
	openInterest := n.optional("open_interest", f.OpenInterest.String())
	volume := nonNegative(n.optional("24h_amount", f.Amount24h.String()))
	rate := n.optional("est_funding_rate", f.EstFundingRate.String())
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, contractPrices{mark: mark})
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = usdOf(openInterest, mark)
	m.Volume24HUsd = volume
	if rate != nil && period > 0 {
		m.Funding = fundingEvery(*rate, period, unixMillis(f.NextFundingTime))
	}
	return m, true, nil
}
