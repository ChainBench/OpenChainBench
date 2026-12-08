package venue

import (
	"context"
	"net/http"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const okxCryptoCategory = "1"

type OKX struct {
	client  *http.Client
	baseURL string
}

func NewOKX(client *http.Client, baseURL string) *OKX {
	return &OKX{client: client, baseURL: baseURL}
}

func (*OKX) Name() string { return "okx" }

func (*OKX) Kind() snapshot.VenueKind { return snapshot.VenueKindCex }

type okxEnvelope struct {
	Code string `json:"code"`
	Msg  string `json:"msg"`
	Data any    `json:"data"`
}

type okxInstrument struct {
	InstID       string `json:"instId"`
	CtType       string `json:"ctType"`
	CtValCcy     string `json:"ctValCcy"`
	SettleCcy    string `json:"settleCcy"`
	State        string `json:"state"`
	RuleType     string `json:"ruleType"`
	InstCategory string `json:"instCategory"`
}

type okxTicker struct {
	InstID    string `json:"instId"`
	Last      string `json:"last"`
	BidPx     string `json:"bidPx"`
	AskPx     string `json:"askPx"`
	VolCcy24h string `json:"volCcy24h"`
}

type okxMarkPrice struct {
	InstID string `json:"instId"`
	MarkPx string `json:"markPx"`
}

type okxOpenInterest struct {
	InstID string `json:"instId"`
	OiUsd  string `json:"oiUsd"`
}

type okxFunding struct {
	InstID          string `json:"instId"`
	FundingRate     string `json:"fundingRate"`
	FundingTime     string `json:"fundingTime"`
	NextFundingTime string `json:"nextFundingTime"`
}

type okxBoard struct {
	instruments  []okxInstrument
	tickers      []okxTicker
	marks        []okxMarkPrice
	openInterest []okxOpenInterest
	funding      []okxFunding
}

type okxRow struct {
	mark    okxMarkPrice
	ticker  okxTicker
	oi      okxOpenInterest
	funding okxFunding
}

func (o *OKX) Markets(ctx context.Context) ([]snapshot.Market, error) {
	board, err := o.fetchBoard(ctx)
	if err != nil {
		return nil, err
	}
	return board.markets(o.Name())
}

func (o *OKX) fetchBoard(ctx context.Context) (okxBoard, error) {
	var board okxBoard
	reads := []struct {
		path string
		out  any
	}{
		{"/api/v5/public/instruments?instType=SWAP", &board.instruments},
		{"/api/v5/market/tickers?instType=SWAP", &board.tickers},
		{"/api/v5/public/mark-price?instType=SWAP", &board.marks},
		{"/api/v5/public/open-interest?instType=SWAP", &board.openInterest},
		{"/api/v5/public/funding-rate?instId=ANY", &board.funding},
	}
	for _, r := range reads {
		if err := o.get(ctx, r.path, r.out); err != nil {
			return okxBoard{}, err
		}
	}
	return board, nil
}

func (board okxBoard) markets(venue string) ([]snapshot.Market, error) {
	bases := board.perpetualBases()
	tickers := indexBy(board.tickers, func(t okxTicker) string { return t.InstID })
	openInterest := indexBy(board.openInterest, func(o okxOpenInterest) string { return o.InstID })
	funding := indexBy(board.funding, func(f okxFunding) string { return f.InstID })
	markets := make([]snapshot.Market, 0, len(bases))
	for _, mark := range board.marks {
		base, listed := bases[mark.InstID]
		if !listed {
			continue
		}
		row := okxRow{
			mark:    mark,
			ticker:  tickers[mark.InstID],
			oi:      openInterest[mark.InstID],
			funding: funding[mark.InstID],
		}
		m, ok, err := row.market(listing{venue: venue, venueSymbol: mark.InstID, base: base})
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (row okxRow) market(l listing) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: l.venueSymbol}
	prices := contractPrices{
		mark: n.required("markPx", row.mark.MarkPx),
		bid:  zeroIfAbsent(n.optional("bidPx", row.ticker.BidPx)),
		ask:  zeroIfAbsent(n.optional("askPx", row.ticker.AskPx)),
	}
	openInterest := nonNegative(n.optional("oiUsd", row.oi.OiUsd))
	baseVolume := n.optional("volCcy24h", row.ticker.VolCcy24h)
	last := n.optional("last", row.ticker.Last)
	rate := n.optional("fundingRate", row.funding.FundingRate)
	settleMs := n.optional("fundingTime", row.funding.FundingTime)
	followingMs := n.optional("nextFundingTime", row.funding.NextFundingTime)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	m, ok := newMarket(l, prices)
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestUsd = openInterest
	m.Volume24HUsd = nonNegative(product(baseVolume, last))
	if settleMs != nil && followingMs != nil {
		interval := time.Duration(*followingMs-*settleMs) * time.Millisecond
		m.Funding = fundingWhenKnown(rate, interval, unixMillis(int64(*settleMs)))
	}
	return m, true, nil
}

func (board okxBoard) perpetualBases() map[string]string {
	bases := make(map[string]string)
	for _, i := range board.instruments {
		if i.CtType == "linear" && i.SettleCcy == "USDT" && i.State == "live" &&
			i.RuleType == "normal" && i.InstCategory == okxCryptoCategory {
			bases[i.InstID] = i.CtValCcy
		}
	}
	return bases
}

func (o *OKX) get(ctx context.Context, path string, data any) error {
	env := okxEnvelope{Data: data}
	if err := getJSON(ctx, o.client, o.baseURL+path, &env); err != nil {
		return err
	}
	if env.Code != "0" {
		return apiError(o.Name(), path, env.Code, env.Msg)
	}
	return nil
}
