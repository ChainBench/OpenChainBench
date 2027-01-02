package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"
)

const (
	oursAPIBase        = "https://api.ours.meme"
	oursLowFeeMode     = "low-fee"
	oursPriceDecimals  = 12
	oursFeeToleranceBp = 0.001
)

var oursFees = gmxFeeFactors{PositiveBps: 2.0, NegativeBps: 3.5}

var oursBSC = gmxContracts{
	Reader:    "0x77207b6c3395927AAeee9252A4aa2133Bb8930C4",
	DataStore: "0x7323E79DBfFC5e8f734aC61a7feE1e762815E972",
}

var oursMarkets = map[string]string{
	"ETH": "0x3bf698c54db31630e4bf3af0a1e258da2765d9e0",
	"BTC": "0x8637505625b5f7742c9cc3859707e176fb59366a",
	"SOL": "0xf2c5c6385e38f51d046ce4c7fa67bf1c727bded8",
}

type oursMarketItem struct {
	Address       string  `json:"address"`
	FundingHourly float64 `json:"fundingHourly"`
}

type oursRoute struct {
	MarketID        string  `json:"marketId"`
	FeeMode         string  `json:"feeMode"`
	CapacityRoomUSD float64 `json:"capacityRoomUsd"`
	Prices          struct {
		Entry float64 `json:"estimatedEntryPrice"`
		Exit  float64 `json:"estimatedExitPriceAtUnchangedMid"`
	} `json:"prices"`
	Costs struct {
		OpenFeeBps float64 `json:"openPositionFeeBps"`
	} `json:"costs"`
}

type oursRoutes struct {
	Routes   []oursRoute `json:"routes"`
	Excluded []struct {
		MarketID string `json:"marketId"`
		Reason   string `json:"reason"`
	} `json:"excluded"`
}

type oursReply[T any] struct {
	Code int    `json:"code"`
	Msg  string `json:"msg"`
	Data T      `json:"data"`
}

func oursDecode[T any](body []byte) (T, error) {
	var reply oursReply[T]
	if err := json.Unmarshal(body, &reply); err != nil {
		return reply.Data, fmt.Errorf("parse: %w", err)
	}
	if reply.Code != 0 {
		return reply.Data, fmt.Errorf("code_%d: %s", reply.Code, truncate(reply.Msg, 200))
	}
	return reply.Data, nil
}

func oursReadFunding(client *http.Client, base, market string) (float64, error) {
	resp, err := client.Get(base + "/api/v1/markets")
	if err != nil {
		return 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return 0, err
	}
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("status_%d: %s", resp.StatusCode, truncate(string(body), 200))
	}
	markets, err := oursDecode[[]oursMarketItem](body)
	if err != nil {
		return 0, err
	}
	for _, m := range markets {
		if strings.EqualFold(m.Address, market) {
			return m.FundingHourly * 100, nil
		}
	}
	return 0, errors.New("market not listed")
}

func oursReadRoute(
	client *http.Client,
	base string,
	v VenueConfig,
	side string,
) (oursRoute, error) {
	body, err := postJSON(client, base+"/api/agent/tools/quote_perp_routes", map[string]any{
		"under": v.Asset, "side": side, "notionalUsd": v.NotionalUSD,
	})
	if err != nil {
		return oursRoute{}, err
	}
	quote, err := oursDecode[oursRoutes](body)
	if err != nil {
		return oursRoute{}, err
	}
	market := oursMarkets[v.Asset]
	for _, r := range quote.Routes {
		if strings.EqualFold(r.MarketID, market) {
			return r, r.validate()
		}
	}
	for _, e := range quote.Excluded {
		if strings.EqualFold(e.MarketID, market) {
			return oursRoute{}, fmt.Errorf("market refuses the size: %s", truncate(e.Reason, 80))
		}
	}
	return oursRoute{}, errors.New("market not quoted")
}

func (r oursRoute) validate() error {
	isRate := func(bps float64) bool {
		return math.Abs(r.Costs.OpenFeeBps-bps) < oursFeeToleranceBp
	}
	switch {
	case r.FeeMode != oursLowFeeMode:
		return fmt.Errorf("unexpected fee mode %q", truncate(r.FeeMode, 40))
	case !isRate(oursFees.PositiveBps) && !isRate(oursFees.NegativeBps):
		return fmt.Errorf("unexpected position fee %g bps", r.Costs.OpenFeeBps)
	case r.Prices.Entry <= 0 || r.Prices.Exit <= 0:
		return errors.New("missing oracle bid/ask")
	}
	return nil
}

func oursMarketPrices(r oursRoute) gmxMarketPrices {
	usdc := usdScaled(1, oursPriceDecimals)
	collateral := gmxPriceRange{Min: usdc, Max: usdc}
	return gmxMarketPrices{
		Index: gmxPriceRange{
			Min: usdScaled(min(r.Prices.Entry, r.Prices.Exit), oursPriceDecimals),
			Max: usdScaled(max(r.Prices.Entry, r.Prices.Exit), oursPriceDecimals),
		},
		Long:  collateral,
		Short: collateral,
	}
}

func oursQuotes(
	client *http.Client,
	base, rpcURL string,
	v VenueConfig,
) (map[float64]oracleQuote, error) {
	long, err := oursReadRoute(client, base, v, "long")
	if err != nil {
		return nil, fmt.Errorf("long quote: %w", err)
	}
	short, err := oursReadRoute(client, base, v, "short")
	if err != nil {
		return nil, fmt.Errorf("short quote: %w", err)
	}
	room := min(long.CapacityRoomUSD, short.CapacityRoomUSD)
	var open, beyond []float64
	for _, n := range oracleNotionals(v.NotionalUSD) {
		if n <= room {
			open = append(open, n)
		} else {
			beyond = append(beyond, n)
		}
	}
	if len(open) == 0 {
		return nil, errBeyondCapacity
	}
	probe := gmxImpactProbe(oursBSC, oursMarkets[v.Asset], oursMarketPrices(long), oursFees)
	quotes, err := quoteOracle(client, rpcURL, open, probe)
	if err != nil {
		return nil, fmt.Errorf("bsc_rpc: %w", err)
	}
	for _, n := range beyond {
		quotes[n] = oracleQuote{Err: errBeyondCapacity}
	}
	return quotes, nil
}

func fetchOurs(v VenueConfig, base, rpcURL string) (s PerpSample) {
	s = PerpSample{Venue: v.Slug, Asset: v.Asset, At: time.Now().UTC().Format(time.RFC3339)}
	start := time.Now()
	client := &http.Client{Timeout: 10 * time.Second}
	defer func() { s.FetchLatencyMs = time.Since(start).Milliseconds() }()

	market, ok := oursMarkets[v.Asset]
	if !ok {
		s.Err = "unsupported_asset"
		return s
	}
	funding, err := oursReadFunding(client, base, market)
	if err != nil {
		s.Err = fmt.Sprintf("markets: %v", err)
		return s
	}
	quotes, err := oursQuotes(client, base, rpcURL, v)
	if err != nil {
		s.Err = fmt.Sprintf("quote: %v", err)
		return s
	}
	s.FundingRatePerHrBps = funding
	applyOracleQuotes(&s, v.NotionalUSD, quotes)
	return s
}
