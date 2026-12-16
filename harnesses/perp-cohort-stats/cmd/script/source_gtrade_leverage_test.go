package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
)

// Nova is read through the Gains leverage path with a different diamond, and
// each deployment's pair list hardcodes the pair INDICES. A fork can renumber
// its registry without changing anything else. Reading the wrong index would publish a
// different asset's terms under Nova's name, silently and plausibly: pair 7
// would still answer with a real leverage and a real threshold.
//
// So the indices are checked against each deployment's own registry rather
// than trusted.

func TestGtradeVenuesAreDistinctDeployments(t *testing.T) {
	if len(gtradeVenues) < 2 {
		t.Fatal("expected at least Gains and Nova")
	}
	seenVenue := map[string]bool{}
	seenDiamond := map[string]bool{}
	for _, g := range gtradeVenues {
		if seenVenue[g.venue] {
			t.Errorf("venue %q listed twice; its gauges would be written twice", g.venue)
		}
		if seenDiamond[g.diamond] {
			t.Errorf("diamond %s listed twice; two venues would publish one book's terms", g.diamond)
		}
		seenVenue[g.venue] = true
		seenDiamond[g.diamond] = true
	}
	if !seenVenue["gains"] || !seenVenue["nova"] {
		t.Errorf("want gains and nova, got %v", seenVenue)
	}
}

func TestGtradePairIndicesCoverTheBenchMarkets(t *testing.T) {
	// A market in a pair list that the bench does not list would publish a row
	// no tab can show; a bench market missing from a pair list drops the venue
	// from that tab without any error.
	for _, g := range gtradeVenues {
		for market := range g.pairs {
			if !leverageTermsMarkets[market] {
				t.Errorf("%s pairs have %q, which is not a bench market", g.venue, market)
			}
		}
		for market := range leverageTermsMarkets {
			idxs, ok := g.pairs[market]
			if !ok || len(idxs) == 0 {
				t.Errorf("%s: bench market %q has no gTrade pair indices", g.venue, market)
			}
		}
	}
}

// expectedGtradeSymbols is what each index in the pair lists must be. The standard
// pair carries the bare symbol and the degen pair the DEGEN suffix, which is
// how the two products are told apart in the registry.
var expectedGtradeSymbols = map[int64]string{
	0:   "BTC",
	1:   "ETH",
	300: "BTCDEGEN",
	313: "ETHDEGEN",
	458: "BTC1000",
	496: "BTC1000",
	497: "ETH1000",
}

type gtradeTVPairs struct {
	Pairs []struct {
		From string `json:"from"`
		To   string `json:"to"`
	} `json:"pairs"`
}

// TestGtradeLeveragePairIndices checks, against each deployment's live
// registry, that the hardcoded indices still name the assets they are supposed
// to. Off by default so the suite stays hermetic; this is the failure a
// fixture cannot see, because the fixture would be the stale thing.
func TestGtradeLeveragePairIndices(t *testing.T) {
	if os.Getenv("OCB_LIVE") == "" {
		t.Skip("set OCB_LIVE=1 to read the Gains and Nova registries")
	}
	hosts := map[string]string{
		"gains": "https://backend-arbitrum.gains.trade/trading-variables",
		"nova":  "https://backend-arbitrum.nova.markets/trading-variables",
	}
	client := &http.Client{Timeout: 30 * time.Second}
	for _, g := range gtradeVenues {
		venue, url := g.venue, hosts[g.venue]
		req, err := http.NewRequest("GET", url, nil)
		if err != nil {
			t.Fatalf("%s: %v", venue, err)
		}
		req.Header.Set("User-Agent", leverageTermsUA)
		resp, err := client.Do(req)
		if err != nil {
			t.Errorf("%s: %v", venue, err)
			continue
		}
		body, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			t.Errorf("%s: %v", venue, err)
			continue
		}
		var tv gtradeTVPairs
		if err := json.Unmarshal(body, &tv); err != nil {
			t.Errorf("%s: %v", venue, err)
			continue
		}
		for _, idx := range slices.Concat(g.pairs["BTC"], g.pairs["ETH"]) {
			want := expectedGtradeSymbols[idx]
			if int(idx) >= len(tv.Pairs) {
				t.Errorf("%s: pair %d is beyond its %d-pair registry", venue, idx, len(tv.Pairs))
				continue
			}
			got := tv.Pairs[idx].From
			if got != want {
				t.Errorf("%s: pair %d is %s/%s, want %s. Its pair list would publish the wrong asset's terms",
					venue, idx, got, tv.Pairs[idx].To, want)
			}
		}
		t.Logf("%s: %d pairs, indices verified", venue, len(tv.Pairs))
	}
}

// TestGtradeLeverageTermsLive reads both diamonds and prints the terms side by
// side. The assertion is that the two deployments are the same product with
// different pricing, which is the claim the bench row and the perp-cost rows
// both rest on: same leverage, same liquidation threshold, different fee.
func TestGtradeLeverageTermsLive(t *testing.T) {
	if os.Getenv("OCB_LIVE") == "" {
		t.Skip("set OCB_LIVE=1 to eth_call the Gains and Nova diamonds")
	}
	s := NewLeverageTermsSource()
	byKey := map[string]venueTerms{}
	for _, g := range gtradeVenues {
		ts := s.fetchGtrade(g.venue, g.diamond, g.pairs)
		if len(ts) == 0 {
			t.Errorf("%s returned nothing; its diamond or selectors may have moved", g.venue)
			continue
		}
		for _, v := range ts {
			key := fmt.Sprintf("%s/%s/%s", g.venue, v.market, strconv.FormatFloat(v.maxLev, 'f', 0, 64))
			byKey[key] = v
			// costPerLeg is already a percentage of notional: fees() word 0
			// at 1e10 gives 0.035 for 0.035%, not for 3.5%. Printing it
			// times 100 under a % sign is the unit slip this codebase
			// documents in gtradePairFee, so it is printed as bps.
			t.Logf("%-6s %-4s min=%7.2f max=%7.2f fee/leg=%.4f%% (%.2f bps)",
				g.venue, v.market, v.minLev, v.maxLev, v.costPerLeg, v.costPerLeg*100)
		}
	}
	// The two deployments must agree on leverage and disagree on fee at the
	// standard pair. If they ever agree on everything, the fork has been
	// repriced and the perp-cost rows need re-reading.
	for _, market := range []string{"BTC", "ETH"} {
		g, gok := byKey["gains/"+market+"/200"]
		n, nok := byKey["nova/"+market+"/200"]
		if !gok || !nok {
			t.Errorf("%s: missing a 200x standard row (gains=%v nova=%v)", market, gok, nok)
			continue
		}
		if g.maxLev != n.maxLev || g.minLev != n.minLev {
			t.Errorf("%s: leverage bounds diverged, gains %v-%v vs nova %v-%v",
				market, g.minLev, g.maxLev, n.minLev, n.maxLev)
		}
		if n.costPerLeg <= g.costPerLeg {
			t.Errorf("%s: nova fee %.4f%% is no longer above gains %.4f%%; the perp-cost rows say it is",
				market, n.costPerLeg*100, g.costPerLeg*100)
		}
	}
}

type fakeGtradePair struct {
	maxLev, minLev, fee int64
	liq                 string
}

var fakeGtradePairs = map[int64]fakeGtradePair{
	0:   {200000, 1100, 350000000, stdLiqParams},
	1:   {200000, 1100, 350000000, stdLiqParams},
	300: {500000, 500000, 200000000, degenLiqParams},
	313: {500000, 500000, 200000000, degenLiqParams},
	458: {1000000, 999999, 100000000, degenLiqParams},
	496: {1000000, 700000, 150000000, x1000LiqParams},
	497: {1000000, 700000, 150000000, x1000LiqParams},
}

func fakeWords(vals ...int64) string {
	out := "0x"
	for _, v := range vals {
		out += fmt.Sprintf("%064x", v)
	}
	return out
}

type fakeGtradeRPC struct {
	t            *testing.T
	failMinLevAt int64
	zeroFeeAt    int64
	onCall       func()
}

func (f fakeGtradeRPC) answer(selector string, idx int64) string {
	p, ok := fakeGtradePairs[idx]
	if !ok {
		f.t.Fatalf("pair %d was read but no deployment lists it", idx)
	}
	switch selector {
	case selPairMaxLev:
		return fakeWords(p.maxLev)
	case selPairMinLev:
		return fakeWords(p.minLev)
	case selPairLiqParam:
		return p.liq
	case selPairs:
		return fakeWords(0, 0, 0, 0, 0, 0, 0, 0, 0, idx)
	case selFees:
		return fakeWords(p.fee)
	}
	f.t.Fatalf("unexpected selector %s", selector)
	return ""
}

func (f fakeGtradeRPC) RoundTrip(req *http.Request) (*http.Response, error) {
	reply := func(code int, body string) (*http.Response, error) {
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
	}
	if req.URL.String() != gainsArbRPC {
		return reply(http.StatusServiceUnavailable, "")
	}
	answer := func(result string) (*http.Response, error) {
		body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "result": result})
		return reply(http.StatusOK, string(body))
	}
	var call struct {
		Params []json.RawMessage `json:"params"`
	}
	var tx struct {
		Data string `json:"data"`
	}
	if err := json.NewDecoder(req.Body).Decode(&call); err != nil || len(call.Params) == 0 {
		f.t.Fatalf("rpc body: %v", err)
	}
	if err := json.Unmarshal(call.Params[0], &tx); err != nil {
		f.t.Fatalf("rpc tx: %v", err)
	}
	idx, err := strconv.ParseInt(tx.Data[10:], 16, 64)
	if err != nil {
		f.t.Fatalf("rpc arg: %v", err)
	}
	if f.onCall != nil {
		f.onCall()
	}
	if f.failMinLevAt != 0 && idx == f.failMinLevAt && tx.Data[:10] == selPairMinLev {
		return reply(http.StatusOK, `{"jsonrpc":"2.0","id":1,"error":{"message":"rate limited"}}`)
	}
	if f.zeroFeeAt != 0 && idx == f.zeroFeeAt && tx.Data[:10] == selFees {
		return answer(fakeWords(0))
	}
	return answer(f.answer(tx.Data[:10], idx))
}

func TestX1000PairsPublishTheThousandTab(t *testing.T) {
	s := &LeverageTermsSource{client: &http.Client{Transport: fakeGtradeRPC{t: t}}}
	if _, err := s.Fetch(); err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if got := testutil.ToFloat64(perpLeverageMax.WithLabelValues("nova", "BTC", "1000x")); got != 1000 {
		t.Fatalf("nova BTC max leverage on the 1000x tab = %v, want 1000", got)
	}
	approx(t, "nova BTC room at 1000x", testutil.ToFloat64(perpLiqPriceMovePct.WithLabelValues("nova", "BTC", "1000x")), 0.06, 1e-9)
	approx(t, "nova BTC room at its max", testutil.ToFloat64(perpLiqPriceMovePct.WithLabelValues("nova", "BTC", "all")), 0.06, 1e-9)
	if got := testutil.ToFloat64(perpLeverageMax.WithLabelValues("nova", "ETH", "1000x")); got != 0 {
		t.Fatalf("nova ETH on the 1000x tab = %v, want no row", got)
	}
	for _, market := range []string{"BTC", "ETH"} {
		if got := testutil.ToFloat64(perpLeverageMax.WithLabelValues("gains", market, "1000x")); got != 1000 {
			t.Fatalf("gains %s max leverage on the 1000x tab = %v, want 1000", market, got)
		}
		approx(t, "gains "+market+" room at 1000x", testutil.ToFloat64(perpLiqPriceMovePct.WithLabelValues("gains", market, "1000x")), 0.06, 1e-9)
		approx(t, "gains "+market+" room at 500x", testutil.ToFloat64(perpLiqPriceMovePct.WithLabelValues("gains", market, "500x")), 0.12, 1e-9)
	}
}

func TestLeverageTermsFetch_MinLeverageReadFails(t *testing.T) {
	novaBTC := func(tab string) float64 {
		return testutil.ToFloat64(perpLiqPriceMovePct.WithLabelValues("nova", "BTC", tab))
	}
	fetchErrors := func() float64 {
		return testutil.ToFloat64(perpCohortFetchErrors.WithLabelValues("nova", srcLeverageTerms, "other"))
	}
	fetch := func(rpc fakeGtradeRPC) {
		s := &LeverageTermsSource{client: &http.Client{Transport: rpc}}
		if _, err := s.Fetch(); err != nil {
			t.Fatalf("fetch: %v", err)
		}
	}

	fetch(fakeGtradeRPC{t: t})
	roomAt50 := novaBTC("50x")
	errorsBefore := fetchErrors()

	fetch(fakeGtradeRPC{t: t, failMinLevAt: 458})
	if got := testutil.ToFloat64(perpLeverageMax.WithLabelValues("nova", "BTC", "1000x")); got != 0 {
		t.Fatalf("nova BTC on the 1000x tab = %v, want no row", got)
	}
	approx(t, "nova BTC room at 50x", novaBTC("50x"), roomAt50, 1e-12)
	if got := fetchErrors(); got != errorsBefore+1 {
		t.Fatalf("fetch errors went from %v to %v, want one more", errorsBefore, got)
	}
}

func fetchLeverageTerms(t *testing.T, rpc fakeGtradeRPC) {
	t.Helper()
	s := &LeverageTermsSource{client: &http.Client{Transport: rpc}}
	if _, err := s.Fetch(); err != nil {
		t.Fatalf("fetch: %v", err)
	}
}

func TestLeverageTermsFetch_PublishesHighLeverageEV(t *testing.T) {
	fetchLeverageTerms(t, fakeGtradeRPC{t: t})
	for _, key := range [][3]string{
		{"nova-x1000", "BTC", "1000x-tp010"},
		{"nova-x500", "ETH", "all"},
		{"gains-x500", "BTC", "500x-tp050"},
	} {
		if _, ok := published(key[0], key[1], key[2]); !ok {
			t.Errorf("%v: not published after a fetch", key)
		}
	}
}

func TestLeverageTermsFetch_ZeroFeeSkipsThePair(t *testing.T) {
	parseErrors := func() float64 {
		return testutil.ToFloat64(perpCohortFetchErrors.WithLabelValues("gains", srcLeverageTerms, "parse"))
	}
	before := parseErrors()
	fetchLeverageTerms(t, fakeGtradeRPC{t: t, zeroFeeAt: 300})
	if _, ok := published("gains-x500", "BTC", "all"); ok {
		t.Error("gains-x500 BTC published from a fee read as zero")
	}
	if _, ok := published("gains-x500", "ETH", "all"); !ok {
		t.Error("gains-x500 ETH dropped with the BTC pair")
	}
	if got := parseErrors(); got != before+1 {
		t.Errorf("gains parse errors went from %v to %v, want one more", before, got)
	}
}

func TestLeverageTermsFetch_ScrapeDuringReadsSeesPreviousSweep(t *testing.T) {
	fetchLeverageTerms(t, fakeGtradeRPC{t: t})
	var during []float64
	fetchLeverageTerms(t, fakeGtradeRPC{t: t, onCall: func() {
		during = append(during, testutil.ToFloat64(perpLeverageMax.WithLabelValues("nova", "BTC", "1000x")))
	}})
	if len(during) == 0 {
		t.Fatal("no gTrade call was made")
	}
	for i, v := range during {
		if v != 1000 {
			t.Fatalf("call %d saw nova BTC 1000x max leverage %v, want the previous sweep's 1000", i, v)
		}
	}
}
