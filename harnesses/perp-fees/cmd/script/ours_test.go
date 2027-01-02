package main

import (
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const (
	oursTestBid = 1533.297068
	oursTestAsk = 1533.323924
	oursTestMid = (oursTestBid + oursTestAsk) / 2
)

type oursQuoteFor func(side string) string

func always(reply string) oursQuoteFor {
	return func(string) string { return reply }
}

func oursRouteJSON(feeMode string, feeBps, room float64) oursQuoteFor {
	return func(side string) string {
		entry, exit := oursTestAsk, oursTestBid
		if side == "short" {
			entry, exit = exit, entry
		}
		return fmt.Sprintf(oursRouteReply, feeMode, room, entry, exit, feeBps)
	}
}

const oursRouteReply = `{"code":0,"msg":"success","data":{"routes":[{
		"marketId":"0x3Bf698c54dB31630e4Bf3aF0A1E258DA2765D9e0",
		"feeMode":%q,"capacityRoomUsd":%g,
		"prices":{"oracleMid":1533.310496,"estimatedEntryPrice":%f,
			"estimatedExitPriceAtUnchangedMid":%f},
		"costs":{"openPositionFeeBps":%g}}],"excluded":[]}}`

const oursRefusal = `{"code":0,"msg":"success","data":{"routes":[],"excluded":[{
	"marketId":"0x3Bf698c54dB31630e4Bf3aF0A1E258DA2765D9e0",
	"reason":"insufficient_pool_liquidity"}]}}`

func fakeOursAPI(t *testing.T, quote oursQuoteFor) string {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/markets", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"code":0,"data":[
			{"address":"0x3bf698c54db31630e4bf3af0a1e258da2765d9e0","fundingHourly":0.01}]}`))
	})
	mux.HandleFunc("POST /api/agent/tools/quote_perp_routes",
		func(w http.ResponseWriter, r *http.Request) {
			var ask struct{ Side string }
			if err := json.NewDecoder(r.Body).Decode(&ask); err != nil {
				t.Errorf("decode quote request: %v", err)
			}
			_, _ = w.Write([]byte(quote(ask.Side)))
		})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv.URL
}

func oursReader(t *testing.T, impactBps float64) string {
	t.Helper()
	srv := fakeRPC(t, func(_ int, data string) map[string]any {
		bid, _ := new(big.Int).SetString(argWord(data, 2), 16)
		ask, _ := new(big.Int).SetString(argWord(data, 3), 16)
		long := strings.HasSuffix(data, abiBool(true))
		price, sign := bid, -1.0
		if long {
			price, sign = ask, 1.0
		}
		usd, _ := new(big.Float).SetInt(price).Float64()
		filled := usdScaled(usd*(1+sign*impactBps/1e4), 0)
		return map[string]any{"result": abiWord(0) + abiUint(filled) + abiBool(!long)}
	})
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestFetchOurs_PricesTheSizesThePoolCanOpen(t *testing.T) {
	v := VenueConfig{Slug: "ours", Asset: "ETH", NotionalUSD: 1000}
	api := fakeOursAPI(t, oursRouteJSON("low-fee", 3.5, 12000))

	s := fetchOurs(v, api, oursReader(t, 0.5))

	halfSpread := (oursTestAsk - oursTestMid) / oursTestMid * 1e4
	wantSpread := halfSpread + 0.5
	wantFee := (oursFees.PositiveBps + oursFees.NegativeBps) / 2
	if s.Err != "" || abs(s.TakerFeeBps-wantFee) > 1e-9 || abs(s.SpreadBps-wantSpread) > 1e-3 {
		t.Fatalf("sample = %+v, want fee %v spread %v", s, wantFee, wantSpread)
	}
	if abs(s.FundingRatePerHrBps-1) > 1e-9 {
		t.Errorf("funding = %v bps/h, want 1", s.FundingRatePerHrBps)
	}
	if len(s.Tiers) != 2 || s.Tiers[0].Notional != "1000" || s.Tiers[1].Notional != "10000" {
		t.Errorf("tiers = %+v, want $1k and $10k", s.Tiers)
	}
	if strings.Join(s.SkippedTiers, ",") != "100000,1000000" {
		t.Errorf("skipped = %v, want $100k and $1M", s.SkippedTiers)
	}
}

func TestFetchOurs_PublishesNothingWithoutAHeadlineQuote(t *testing.T) {
	cases := map[string]oursQuoteFor{
		"size refused":       always(oursRefusal),
		"no room left":       oursRouteJSON("low-fee", 3.5, 999),
		"other fee mode":     oursRouteJSON("spread-fee", 0, 12000),
		"unknown fee rate":   oursRouteJSON("low-fee", 5, 12000),
		"api error":          always(`{"code":42,"msg":"paused","data":null}`),
		"market not in list": always(`{"code":0,"data":{"routes":[],"excluded":[]}}`),
	}
	for name, quote := range cases {
		t.Run(name, func(t *testing.T) {
			v := VenueConfig{Slug: "ours", Asset: "ETH", NotionalUSD: 1000}

			s := fetchOurs(v, fakeOursAPI(t, quote), oursReader(t, 0))

			if s.Err == "" || len(s.Tiers) != 0 || s.AllInBps != 0 {
				t.Errorf("published %+v", s)
			}
		})
	}
}
