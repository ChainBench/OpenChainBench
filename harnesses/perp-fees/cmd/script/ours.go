package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	oursAPIBase = "https://api.ours.meme"
	// Default fee mode on Ours v1: OI-balancing position fee
	// (0.02% when improving balance, 0.035% standard, 0% profit haircut).
	oursBalancingFeeBps = 2.0
	oursStandardFeeBps  = 3.5
	// ERC-20 / OLP totalSupply() selector to verify live on-chain pool state via BSC RPC.
	selTotalSupply = "0x18160ddd"
)

// Ours v1 market pool addresses on BNB Smart Chain mainnet (chainId 56),
// one market per index asset (USDC-collateral Pyth 50x markets).
var oursMarkets = map[string]string{
	"ETH": "0x3bf698c54db31630e4bf3af0a1e258da2765d9e0",
	"BTC": "0x8637505625b5f7742c9cc3859707e176fb59366a",
	"SOL": "0xf2c5c6385e38f51d046ce4c7fa67bf1c727bded8",
}

type oursMarketItem struct {
	ID            string  `json:"id"`
	Sym           string  `json:"sym"`
	Under         string  `json:"under"`
	Address       string  `json:"address"`
	Official      bool    `json:"official"`
	Pool          float64 `json:"pool"`
	OI            float64 `json:"oi"`
	LongPct       float64 `json:"longPct"`
	FundingHourly float64 `json:"fundingHourly"`
	FeeMode       string  `json:"feeMode"`
}

type oursMarketsResp struct {
	Code int              `json:"code"`
	Data []oursMarketItem `json:"data"`
}

func oursReadMarket(client *http.Client, asset string) (oursMarketItem, error) {
	targetAddr, ok := oursMarkets[asset]
	if !ok {
		return oursMarketItem{}, fmt.Errorf("unsupported_asset: %s", asset)
	}
	req, err := http.NewRequest("GET", oursAPIBase+"/api/v1/markets", nil)
	if err != nil {
		return oursMarketItem{}, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return oursMarketItem{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return oursMarketItem{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return oursMarketItem{}, fmt.Errorf("status_%d: %s", resp.StatusCode, truncate(string(body), 200))
	}
	var out oursMarketsResp
	if err := json.Unmarshal(body, &out); err != nil {
		return oursMarketItem{}, err
	}
	for _, m := range out.Data {
		if strings.EqualFold(m.Address, targetAddr) {
			return m, nil
		}
	}
	return oursMarketItem{}, fmt.Errorf("market_not_found: %s (%s)", asset, targetAddr)
}

func oursVerifyPoolOnChain(client *http.Client, rpcURL, marketAddr string) error {
	if rpcURL == "" {
		return errors.New("missing BSC RPC URL")
	}
	outcomes, err := ethCallBatch(client, rpcURL, []ethCallMsg{
		{To: marketAddr, Data: selTotalSupply},
	})
	if err != nil {
		return err
	}
	if len(outcomes) == 0 || outcomes[0].Err != nil {
		return errors.New("on-chain pool totalSupply call failed")
	}
	if uint256ArgAt(outcomes[0].Result, 0).Sign() <= 0 {
		return errors.New("zero on-chain pool supply")
	}
	return nil
}

func oursBuildQuotes(m oursMarketItem, headline float64) (map[float64]oracleQuote, error) {
	if m.Pool <= 0 {
		return nil, errors.New("missing or zero pool liquidity")
	}
	longFee := oursStandardFeeBps
	shortFee := oursStandardFeeBps
	if m.LongPct > 50 {
		shortFee = oursBalancingFeeBps
	} else if m.LongPct < 50 {
		longFee = oursBalancingFeeBps
	}

	notionals := oracleNotionals(headline)
	quotes := make(map[float64]oracleQuote, len(notionals))
	for _, n := range notionals {
		quotes[n] = oracleQuote{
			Costs: sideCosts{
				Long:     0,
				Short:    0,
				LongFee:  longFee,
				ShortFee: shortFee,
			},
		}
	}
	return quotes, nil
}

func fetchOurs(v VenueConfig, rpcURL string) (s PerpSample) {
	s = PerpSample{Venue: v.Slug, Asset: v.Asset, At: time.Now().UTC().Format(time.RFC3339)}
	start := time.Now()
	client := &http.Client{Timeout: 10 * time.Second}
	defer func() { s.FetchLatencyMs = time.Since(start).Milliseconds() }()

	marketAddr, ok := oursMarkets[v.Asset]
	if !ok {
		s.Err = "unsupported_asset"
		return s
	}

	if err := oursVerifyPoolOnChain(client, rpcURL, marketAddr); err != nil {
		s.Err = fmt.Sprintf("bsc_rpc: %v", err)
		return s
	}

	m, err := oursReadMarket(client, v.Asset)
	if err != nil {
		s.Err = fmt.Sprintf("ours_api: %v", err)
		return s
	}

	quotes, err := oursBuildQuotes(m, v.NotionalUSD)
	if err != nil {
		s.Err = fmt.Sprintf("ours_quotes: %v", err)
		return s
	}

	// fundingHourly is expressed in percent per hour; convert to bps/hr.
	s.FundingRatePerHrBps = m.FundingHourly * 100
	applyOracleQuotes(&s, v.NotionalUSD, quotes)
	return s
}
