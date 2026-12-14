package venue

import (
	"context"
	"net/http"
	"strings"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	ostiumQuote           = "USD"
	ostiumScale           = 1e18
	ostiumBlocksPerSecond = 10.0 / 3
	ostiumCryptoGroup     = "crypto"
	ostiumPairsQuery      = `{ pairs(first: 1000) { from to group { name } longOI shortOI ` +
		`lastRolloverLongPure brokerPremium isNegativeRolloverAllowed ` +
		`maxFundingFeePerBlock } }`
)

type Ostium struct {
	client      *http.Client
	subgraphURL string
	pricesURL   string
}

func NewOstium(client *http.Client, subgraphURL, pricesURL string) *Ostium {
	return &Ostium{client: client, subgraphURL: subgraphURL, pricesURL: pricesURL}
}

func (*Ostium) Name() string { return "ostium" }

func (*Ostium) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type ostiumPair struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Group struct {
		Name string `json:"name"`
	} `json:"group"`
	LongOI                    string `json:"longOI"`
	ShortOI                   string `json:"shortOI"`
	LastRolloverLongPure      string `json:"lastRolloverLongPure"`
	BrokerPremium             string `json:"brokerPremium"`
	IsNegativeRolloverAllowed bool   `json:"isNegativeRolloverAllowed"`
	MaxFundingFeePerBlock     string `json:"maxFundingFeePerBlock"`
}

type ostiumPairsResponse struct {
	Data struct {
		Pairs []ostiumPair `json:"pairs"`
	} `json:"data"`
	Errors []struct {
		Message string `json:"message"`
	} `json:"errors"`
}

type ostiumPrice struct {
	From string  `json:"from"`
	To   string  `json:"to"`
	Bid  float64 `json:"bid"`
	Mid  float64 `json:"mid"`
	Ask  float64 `json:"ask"`
}

type GraphQLError struct {
	URL     string
	Message string
}

func (e *GraphQLError) Error() string { return "graphql " + e.URL + ": " + e.Message }

func (o *Ostium) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var resp ostiumPairsResponse
	body := map[string]string{"query": ostiumPairsQuery}
	if err := postJSON(ctx, o.client, o.subgraphURL, body, &resp); err != nil {
		return nil, err
	}
	if len(resp.Errors) > 0 {
		return nil, &FetchError{
			Code: snapshot.FetchErrorCodeUpstreamStatus,
			Err:  &GraphQLError{URL: o.subgraphURL, Message: resp.Errors[0].Message},
		}
	}
	if len(resp.Data.Pairs) == 0 {
		return nil, decodeError("ostium: subgraph returned no pairs")
	}
	var prices []ostiumPrice
	if err := getJSON(ctx, o.client, o.pricesURL, &prices); err != nil {
		return nil, err
	}
	byPair := make(map[string]ostiumPrice, len(prices))
	for _, p := range prices {
		byPair[p.From+"/"+p.To] = p
	}
	markets := make([]snapshot.Market, 0, len(resp.Data.Pairs))
	for _, p := range resp.Data.Pairs {
		price, priced := byPair[p.From+"/"+p.To]
		if p.To != ostiumQuote || p.Group.Name != ostiumCryptoGroup || !priced {
			continue
		}
		m, ok, err := o.market(p, price)
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (o *Ostium) market(p ostiumPair, price ostiumPrice) (snapshot.Market, bool, error) {
	venueSymbol := p.From + "/" + p.To
	n := numbers{venueSymbol: venueSymbol}
	longTokens := n.required("longOI", p.LongOI) / ostiumScale
	shortTokens := n.required("shortOI", p.ShortOI) / ostiumScale
	pure := n.required("lastRolloverLongPure", p.LastRolloverLongPure) / ostiumScale
	premium := n.required("brokerPremium", p.BrokerPremium) / ostiumScale
	fundingCap := n.required("maxFundingFeePerBlock", p.MaxFundingFeePerBlock)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	if fundingCap != 0 {
		return snapshot.Market{}, false, decodeError(
			"%s: funding enabled, maxFundingFeePerBlock %s", venueSymbol, p.MaxFundingFeePerBlock)
	}
	l := listing{venue: o.Name(), venueSymbol: venueSymbol, base: strings.ToUpper(p.From)}
	m, ok := newMarket(l, contractPrices{mark: price.Mid, bid: price.Bid, ask: price.Ask})
	if !ok {
		return snapshot.Market{}, false, nil
	}
	split, err := openInterestSplit(venueSymbol, longTokens*price.Mid, shortTokens*price.Mid)
	if err != nil {
		return snapshot.Market{}, false, err
	}
	m.OpenInterestSplit = split
	longPerBlock, shortPerBlock := pure+premium, premium-pure
	if !p.IsNegativeRolloverAllowed {
		longPerBlock, shortPerBlock = max(longPerBlock, 0), max(shortPerBlock, 0)
	}
	blocks := carryPeriod.Seconds() * ostiumBlocksPerSecond
	m.Carry = hourlyCarry(longPerBlock*blocks, shortPerBlock*blocks)
	return m, true, nil
}
