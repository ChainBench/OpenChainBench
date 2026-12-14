package venue

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const dydxFundingInterval = time.Hour

type Dydx struct {
	client  *http.Client
	baseURL string
}

func NewDydx(client *http.Client, baseURL string) *Dydx {
	return &Dydx{client: client, baseURL: baseURL}
}

func (*Dydx) Name() string { return "dydx" }

func (*Dydx) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type dydxMarket struct {
	Ticker          string `json:"ticker"`
	Status          string `json:"status"`
	OraclePrice     string `json:"oraclePrice"`
	OpenInterest    string `json:"openInterest"`
	Volume24H       string `json:"volume24H"`
	NextFundingRate string `json:"nextFundingRate"`
}

func (d *Dydx) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var body struct {
		Markets map[string]dydxMarket `json:"markets"`
	}
	if err := getJSON(ctx, d.client, d.baseURL+"/v4/perpetualMarkets", &body); err != nil {
		return nil, err
	}
	markets := make([]snapshot.Market, 0, len(body.Markets))
	for _, dm := range body.Markets {
		base, quotedInUsd := strings.CutSuffix(dm.Ticker, "-USD")
		if dm.Status != "ACTIVE" || !quotedInUsd {
			continue
		}
		m, ok, err := d.market(listing{venue: d.Name(), venueSymbol: dm.Ticker, base: base}, dm)
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (d *Dydx) market(l listing, dm dydxMarket) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: dm.Ticker}
	mark := n.required("oraclePrice", dm.OraclePrice)
	openInterest := n.required("openInterest", dm.OpenInterest)
	volume := nonNegative(n.optional("volume24H", dm.Volume24H))
	rate := n.optional("nextFundingRate", dm.NextFundingRate)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, contractPrices{mark: mark})
	if !ok {
		return snapshot.Market{}, false, nil
	}
	oiUsd := openInterest * mark
	m.OpenInterestUsd = nonNegative(&oiUsd)
	m.Volume24HUsd = volume
	if rate != nil {
		m.Funding = fundingEvery(*rate, dydxFundingInterval, time.Time{})
	}
	return m, true, nil
}
