package main

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// Every fixture in testdata/ is a response recorded byte for byte from the
// real endpoint on 2026-12-24, with its request, time and HTTP status in the
// matching .req.txt. None is written by hand. A test that needs a state no
// endpoint returned that day (a crossed book) derives it from a recorded
// one and says so.

var statusRe = regexp.MustCompile(`(?m)^(?:http_status:|HTTP) (\d+)`)

func fixture(t *testing.T, name string) HTTPResult {
	t.Helper()
	body, err := os.ReadFile("testdata/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	req, err := os.ReadFile("testdata/" + name + ".req.txt")
	if err != nil {
		t.Fatal(err)
	}
	m := statusRe.FindSubmatch(req)
	if m == nil {
		t.Fatalf("%s: no http_status in req.txt", name)
	}
	st, _ := strconv.Atoi(string(m[1]))
	r := HTTPResult{Status: st, Body: body}
	// Same transport classification doJSON applies.
	switch {
	case st == 429:
		r.Outcome, r.Reason = OutcomeRateLimited, ReasonRateLimited
	case st >= 500:
		r.Outcome, r.Reason = OutcomeOutage, ReasonHTTP5xx
	case st == 401 || st == 403:
		r.Outcome, r.Reason = OutcomeOutage, ReasonAuth
	}
	return r
}

// refFromKraken builds the snapshot from the recorded Kraken ticker of the
// same morning, so costs in these tests are against a real mid.
func refFromKraken(t *testing.T) *RefSnapshot {
	t.Helper()
	m, err := parseKrakenTicker(fixture(t, "reference_kraken-ticker"))
	if err != nil {
		t.Fatal(err)
	}
	snap := &RefSnapshot{At: time.Now(), USD: map[string]float64{}, AgeS: map[string]float64{}, Sources: map[string]int{}}
	for k, v := range m {
		snap.USD[k] = v
		snap.AgeS[k] = 1
	}
	// The recorded ticker has no stablecoin pair, so these tests only price
	// BTC and XMR legs against it.
	return snap
}

func TestKrakenXMRBookAllInCost(t *testing.T) {
	bids, asks, out, _ := parseKraken(fixture(t, "kraken_depth-xmrusd"))
	if out != OutcomeOK || len(bids) < 100 || len(asks) < 100 {
		t.Fatalf("out=%s bids=%d asks=%d", out, len(bids), len(asks))
	}
	mid := (bids[0].P + asks[0].P) / 2
	ref := &RefSnapshot{USD: map[string]float64{"XMR": mid}, AgeS: map[string]float64{"XMR": 1}}
	m := newKraken().market("XMR")
	req := QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 1000, Ref: ref}
	q := priceOnBook(req, m, bids, asks)
	c, err := computeCost(req, q)
	if err != nil {
		t.Fatal(err)
	}
	// By hand from the same book (best ask 375.48, 13.829 XMR resting, mid
	// 375.205): 1000/375.48 = 2.663258 XMR; out value at mid after the
	// 0.0027 XMR withdrawal fee = (2.663258 - 0.0027) * 375.205 = 998.255;
	// minus the 0.80% taker fee on $1000 = $8.00 -> 990.255; cost =
	// (1000 - 990.255) / 1000 = 97.45 bps.
	if math.Abs(c.Bps-97.45) > 0.1 {
		t.Fatalf("cost %.3f bps, want 97.45", c.Bps)
	}
	if math.Abs(c.AddedBps["trading"]-80) > 1e-9 || c.AddedBps["withdrawal"] <= 0 {
		t.Fatalf("components %+v", c.AddedBps)
	}
}

func TestBookParsersOnRecordedBooks(t *testing.T) {
	cases := []struct {
		name  string
		parse func(HTTPResult) ([]level, []level, Outcome, string)
	}{
		{"kraken_depth-zecusd", parseKraken},
		{"bitfinex_book-xmrusd", parseBitfinex},
		{"bitfinex_book-zecusd", parseBitfinex},
		{"whitebit_book-xmrusdt", parseWhitebit},
		{"hitbtc_book-xmrusdt", parseHitbtc},
		{"binance_depth-zecusdt", parseBinance},
		{"bitget_book-zecusdt-v2-150", parseBitget},
		{"gemini_book-zecusd", parseGemini},
	}
	for _, c := range cases {
		bids, asks, out, why := c.parse(fixture(t, c.name))
		if out != OutcomeOK {
			t.Fatalf("%s: %s %s", c.name, out, why)
		}
		if len(bids) == 0 || len(asks) == 0 || bids[0].P >= asks[0].P {
			t.Fatalf("%s: bad book, %d/%d", c.name, len(bids), len(asks))
		}
		for i := 1; i < len(bids); i++ {
			if bids[i].P > bids[i-1].P {
				t.Fatalf("%s: bids not sorted", c.name)
			}
		}
		bd, ad := depthWithin(bids, asks, 0.01)
		if bd <= 0 || ad <= 0 {
			t.Fatalf("%s: depth %v %v", c.name, bd, ad)
		}
	}
}

func TestFourStatesStayApart(t *testing.T) {
	// Not listed: Gemini answers 400 InvalidSymbol for XMR.
	if _, _, out, _ := parseGemini(fixture(t, "gemini_details-xmrusd")); out != OutcomeNotListed {
		t.Fatalf("gemini xmr: %s", out)
	}
	// Outage: TradeOgre's Cloudflare wall (403, HTML).
	if _, _, out, _ := parseKraken(fixture(t, "tradeogre_orders-xmrusdt")); out != OutcomeOutage {
		t.Fatalf("tradeogre: %s", out)
	}
	// Unexpected body: an HTML page served with 200 where JSON was due.
	html := fixture(t, "tradeogre_orders-xmrusdt")
	html.Status, html.Outcome, html.Reason = 200, "", ""
	if _, _, out, why := parseKraken(html); out != OutcomeOutage || why != ReasonBadBody {
		t.Fatalf("html as json: %s %s", out, why)
	}
	// Empty book: Xeggex answers with no levels. Not zero, not an outage.
	v := &BookVenue{slug: "xeggex-test", markets: []Market{{Asset: "XMR", Counter: "USD",
		Fetch: func(_ context.Context) ([]level, []level, Outcome, string) {
			return parseWhitebit(fixture(t, "xeggex_book-xmrusdt"))
		}}}}
	ref := &RefSnapshot{USD: map[string]float64{"XMR": 375}, AgeS: map[string]float64{"XMR": 1}}
	q := v.Quote(context.Background(), QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 100, Ref: ref})
	if q.Outcome != OutcomeRefused || q.Reason != ReasonNoOffers {
		t.Fatalf("xeggex: %s %s", q.Outcome, q.Reason)
	}
	// Pool absent: THORChain has no XMR pool.
	if q := parseThorQuote(fixture(t, "thorchain-xmr-quote_usdc_to_xmr_100"), 100, "USDC"); q.Outcome != OutcomeNotListed {
		t.Fatalf("thor xmr: %s %s", q.Outcome, q.Reason)
	}
	// Refusal with a reason: Bitcoin trading halted on THORChain.
	if q := parseThorQuote(fixture(t, "thorchain-zec-quote_btc_to_zec_100"), 1, "BTC"); q.Outcome != OutcomeRefused || q.Reason != ReasonHalted {
		t.Fatalf("thor btc: %s %s", q.Outcome, q.Reason)
	}
}

func TestTHORChainQuoteAndAddresses(t *testing.T) {
	q := parseThorQuote(fixture(t, "thorchain-zec-quote_usdc_to_zec_1000"), 1000, "USDC")
	if q.Outcome != OutcomeOK || q.OutAmount <= 1 || !q.HasAnnounce {
		t.Fatalf("%+v", q)
	}
	if q := parseThorQuote(fixture(t, "thorchain-zec-dest_usdc_to_zec_100_dest_t1"), 100, "USDC"); q.Outcome != OutcomeOK {
		t.Fatalf("t1 destination: %s %s", q.Outcome, q.Reason)
	}
	if q := parseThorQuote(fixture(t, "thorchain-zec-dest_usdc_to_zec_100_dest_u1_malformed"), 100, "USDC"); q.Reason != ReasonBadAddress {
		t.Fatalf("u1 destination: %s %s", q.Outcome, q.Reason)
	}
}

func TestMayaRefusesWith200(t *testing.T) {
	r := fixture(t, "maya-quote_btc_to_zec_100")
	if r.Status != 200 {
		t.Fatalf("fixture status %d: the point of this test is a 200 refusal", r.Status)
	}
	if q := parseThorQuote(r, 0.002, "BTC"); q.Outcome != OutcomeRefused || q.Reason != ReasonHalted {
		t.Fatalf("%s %s", q.Outcome, q.Reason)
	}
	if q := parseThorQuote(fixture(t, "maya-quote_btc_to_zec_100_dest_u1_malformed"), 0.002, "BTC"); q.Reason != ReasonBadAddress {
		t.Fatalf("%s %s", q.Outcome, q.Reason)
	}
}

func TestOneClickDryQuote(t *testing.T) {
	r := fixture(t, "near-intents-zec-quote_usdc_to_zec_100")
	var resp oneClickResp
	_ = json.Unmarshal(r.Body, &resp)
	q := parseOneClick(resp, r, 100, 1e8)
	if q.Outcome != OutcomeOK || math.Abs(q.OutAmount-0.14066574) > 1e-12 || q.AnnouncedS != 160 {
		t.Fatalf("%+v", q)
	}
	if strings.Contains(string(r.Body), "depositAddress") {
		t.Fatal("a dry quote must not carry a deposit address")
	}
	r = fixture(t, "near-intents-zec-dest_usdc_to_zec_100_recipient_u1qq")
	resp = oneClickResp{}
	_ = json.Unmarshal(r.Body, &resp)
	if q := parseOneClick(resp, r, 100, 1e8); q.Outcome != OutcomeRefused || q.Reason != ReasonBadAddress {
		t.Fatalf("%s %s", q.Outcome, q.Reason)
	}
}

func TestEigenwallet(t *testing.T) {
	ms, out, _ := parseEigenwallet(fixture(t, "unstoppableswap_list"))
	if out != OutcomeOK || len(ms) == 0 {
		t.Fatalf("%s %d", out, len(ms))
	}
	ref := refFromKraken(t)
	q := quoteEigen(QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 1000, Ref: ref}, ms)
	if q.Outcome != OutcomeOK || q.Counter != "BTC" {
		t.Fatalf("%+v", q)
	}
	// $1 is below every maker's minimum.
	if q := quoteEigen(QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 1, Ref: ref}, ms); q.Reason != ReasonBelowMin {
		t.Fatalf("%s %s", q.Outcome, q.Reason)
	}
}

func TestBasicSwap(t *testing.T) {
	os, out, _ := parseBasicSwap(fixture(t, "basicswap_orderbook"))
	if out != OutcomeOK || len(os) == 0 {
		t.Fatal(out)
	}
	ref := refFromKraken(t)
	now := int64(1798073345) // the collector's own timestamp in the file
	for _, d := range []Direction{Buy, Sell} {
		q := quoteBasicSwap(QuoteRequest{Asset: "XMR", Direction: d, AmountUSD: 1000, Ref: ref}, os, now)
		if q.Outcome != OutcomeOK {
			t.Fatalf("%s: %s %s", d, q.Outcome, q.Reason)
		}
	}
	// ZEC is not on BasicSwap at all: not listed, not "no offers".
	if q := quoteBasicSwap(QuoteRequest{Asset: "ZEC", Direction: Buy, AmountUSD: 1000, Ref: ref}, os, now); q.Outcome != OutcomeNotListed {
		t.Fatalf("zec: %s", q.Outcome)
	}
	// Ten years later every offer has expired.
	if q := quoteBasicSwap(QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 1000, Ref: ref}, os, now+10*365*86400); q.Reason != ReasonNoOffers {
		t.Fatalf("expired: %s %s", q.Outcome, q.Reason)
	}
}

func TestRetoSwap(t *testing.T) {
	bids, asks, out, _ := parseReto(fixture(t, "haveno_depth-btc-xmr-l2"))
	if out != OutcomeOK {
		t.Fatal(out)
	}
	if _, _, out, _ := parseReto(fixture(t, "haveno_depth-xmr-btc-l2")); out != OutcomeNotListed {
		t.Fatalf("XMR_BTC key: %s", out)
	}
	// Derived, not invented: the recorded book with its sides swapped is
	// crossed, and a crossed book must never be priced.
	swapped := fixture(t, "haveno_depth-btc-xmr-l2")
	var raw map[string]json.RawMessage
	_ = json.Unmarshal(swapped.Body, &raw)
	raw["bids"], raw["asks"] = raw["asks"], raw["bids"]
	swapped.Body, _ = json.Marshal(raw)
	if _, _, out, _ := parseReto(swapped); out != OutcomeOutage {
		t.Fatalf("crossed book priced: %s", out)
	}
	ref := refFromKraken(t)
	q := quoteReto(QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 100, Ref: ref}, bids, asks)
	if q.Outcome != OutcomeOK && q.Outcome != OutcomeRefused {
		t.Fatalf("%+v", q)
	}
}

func TestWrapped(t *testing.T) {
	mid, ok := hlMid(fixture(t, "hyperliquid_l2Book_HXMR"))
	// Best bid 386.5 / best ask 388.71 in the recorded book.
	if !ok || math.Abs(mid-387.605) > 1e-9 {
		t.Fatalf("mid %v %v", mid, ok)
	}
	var both []json.RawMessage
	_ = json.Unmarshal(fixture(t, "hyperliquid_spotMetaAndAssetCtxs").Body, &both)
	pairs, err := parseHLSpotMeta(both[0])
	if err != nil || pairs["HXMR"] != "@1193" || pairs["UZEC"] != "@272" {
		t.Fatalf("%v %v", pairs["HXMR"], err)
	}
}

func TestCostNeverClamped(t *testing.T) {
	ref := &RefSnapshot{USD: map[string]float64{"XMR": 400}, AgeS: map[string]float64{"XMR": 1}}
	req := QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 400, Ref: ref}
	// A maker paying above mid: 400 USD in, 1.01 XMR out.
	c, err := computeCost(req, Quote{Outcome: OutcomeOK, Counter: "USD", InAmount: 400, OutAmount: 1.01})
	if err != nil || math.Abs(c.Bps+100) > 1e-9 {
		t.Fatalf("%v %v", c.Bps, err)
	}
	// A stale reference publishes nothing.
	ref.AgeS["XMR"] = 3600
	if _, err := computeCost(req, Quote{Outcome: OutcomeOK, Counter: "USD", InAmount: 400, OutAmount: 1}); err != errRefStale {
		t.Fatalf("stale reference used: %v", err)
	}
}

func TestReasonsBounded(t *testing.T) {
	if boundReason("something the API made up") != ReasonOther {
		t.Fatal("unbounded reason label")
	}
}

func TestInstantExchanges(t *testing.T) {
	// BitcoinVN: the recorded quote's settleAmount, net of its fees.
	if q := parseBitcoinVN(fixture(t, "bitcoinvn_quote-btc-xmr-1000usd"), 0.02129); q.Outcome != OutcomeOK || q.OutAmount != 2.61182783 {
		t.Fatalf("bitcoinvn: %+v", q)
	}
	if ok, out, _ := parseValidate(fixture(t, "bitcoinvn_validate-zecshielded-taddr"), "valid"); ok || out != OutcomeOK {
		t.Fatalf("bitcoinvn t-addr on shielded method: %v %s", ok, out)
	}
	if ok, out, _ := parseValidate(fixture(t, "bitcoinvn_validate-zecshielded-u1-zechub"), "valid"); !ok || out != OutcomeOK {
		t.Fatalf("bitcoinvn u1: %v %s", ok, out)
	}
	// ChangeNOW: estimate and its "1-15" minutes forecast, upper end.
	q := parseChangeNOW(fixture(t, "changenow_btc-xmr-1000usd"), 0.02129)
	if q.Outcome != OutcomeOK || q.OutAmount != 2.615422 || q.AnnouncedS != 900 {
		t.Fatalf("changenow: %+v", q)
	}
	if ok, out, _ := parseValidate(fixture(t, "changenow_v2-validate-zec-u1-zechub"), "result"); ok || out != OutcomeOK {
		t.Fatalf("changenow u1: %v %s", ok, out)
	}
	if ok, _, _ := parseValidate(fixture(t, "changenow_v2-validate-zec-taddr-valid"), "result"); !ok {
		t.Fatal("changenow t-addr control refused")
	}
	// Exolix: a quote, a below-minimum 200 with toAmount 0 (a refusal, not
	// a zero), and ZEC not listed.
	if q := parseExolix(fixture(t, "exolix_float-btc-xmr-1000usd"), 0.02129); q.Outcome != OutcomeOK || q.OutAmount != 2.61905602 {
		t.Fatalf("exolix: %+v", q)
	}
	if q := parseExolix(fixture(t, "exolix_fixed-btc-xmr-25usd"), 0.000532); q.Outcome != OutcomeRefused || q.Reason != ReasonBelowMin {
		t.Fatalf("exolix min: %s %s", q.Outcome, q.Reason)
	}
	if q := parseExolix(fixture(t, "exolix_float-btc-zec-1000usd"), 0.02129); q.Outcome != OutcomeNotListed {
		t.Fatalf("exolix zec: %s %s", q.Outcome, q.Reason)
	}
	// Wagyu: piconero amounts; a sale against the shared reference.
	if q := parseWagyu(fixture(t, "wagyu_quote-btc-xmr-1000usd"), 0.02129, piconeroXMR); q.Outcome != OutcomeOK || math.Abs(q.OutAmount-2.520951450073) > 1e-12 {
		t.Fatalf("wagyu buy: %+v", q)
	}
	if q := parseWagyu(fixture(t, "wagyu_quote-xmr-btc-1000usd"), 2.657, 1e8); q.Outcome != OutcomeOK || math.Abs(q.OutAmount-0.02173795) > 1e-12 {
		t.Fatalf("wagyu sell: %+v", q)
	}
}

func TestTHORChainZECCostByHand(t *testing.T) {
	// Recorded quote: 1000 USDC (amount=100000000000 in 1e8 units) to ZEC,
	// expected_amount_out 141155270 = 1.4115527 ZEC, net of the outbound
	// (40735 zat) and liquidity (283617 zat) fees. Kraken ZEC/USD of the
	// same morning: ask 708.29, bid 707.93, mid 708.11. USDC is set to $1
	// here so the test isolates the ZEC leg. By hand:
	// out = 1.4115527 * 708.11 = 999.535; cost = (1000 - 999.535) / 1000
	// = 4.65 bps.
	ref := refFromKraken(t)
	ref.USD["USDC"], ref.AgeS["USDC"] = 1, 1
	req := QuoteRequest{Asset: "ZEC", Direction: Buy, AmountUSD: 1000, Ref: ref}
	q := parseThorQuote(fixture(t, "thorchain-zec-quote_usdc_to_zec_1000"), 1000, "USDC")
	c, err := computeCost(req, q)
	if err != nil || math.Abs(c.Bps-4.654) > 0.01 {
		t.Fatalf("cost %.4f bps, %v; want 4.654", c.Bps, err)
	}
}

func TestBitfinexReference(t *testing.T) {
	m, err := parseBitfinexTickers(fixture(t, "reference_bitfinex-tickers"))
	if err != nil || m["XMR"] <= 0 || m["ZEC"] <= 0 || m["BTC"] <= 0 {
		t.Fatalf("%v %v", m, err)
	}
	// A body that is not the ticker array is an error, never a price.
	if _, err := parseBitfinexTickers(fixture(t, "tradeogre_orders-xmrusdt")); err == nil {
		t.Fatal("cloudflare page parsed as tickers")
	}
}

func TestMoreBooks(t *testing.T) {
	cases := []struct {
		name  string
		parse func(HTTPResult) ([]level, []level, Outcome, string)
	}{
		{"htx_depth-xmrusdt-full", parseHTX},
		{"mexc_depth-zecusdt", parseMEXC},
		{"gate_book-zecusdt", parseGate},
		{"coinbase_book-zecusd-l2", parseCoinbase},
		{"okx_books-full-zecusdt", parseOKX},
		{"kucoin_book-zecusdt", parseKuCoin},
		{"poloniex_book-xmrusdt", parsePoloniex},
	}
	for _, c := range cases {
		bids, asks, out, why := c.parse(fixture(t, c.name))
		if out != OutcomeOK || len(bids) == 0 || len(asks) == 0 || bids[0].P >= asks[0].P {
			t.Fatalf("%s: %s %s %d/%d", c.name, out, why, len(bids), len(asks))
		}
	}
	// A venue with an unknown taker fee is never all-in.
	bids, asks, _, _ := parseHTX(fixture(t, "htx_depth-xmrusdt-full"))
	ref := &RefSnapshot{USD: map[string]float64{"XMR": (bids[0].P + asks[0].P) / 2, "USDT": 1}, AgeS: map[string]float64{"XMR": 1, "USDT": 1}}
	m := newHtx().market("XMR")
	for _, d := range []Direction{Buy, Sell} {
		q := priceOnBook(QuoteRequest{Asset: "XMR", Direction: d, AmountUSD: 1000, Ref: ref}, m, bids, asks)
		if q.Outcome != OutcomeOK || !q.FeesIncomplete {
			t.Fatalf("htx %s: %+v", d, q)
		}
	}
}

func TestGodexAndFixedFloat(t *testing.T) {
	if q := parseGodex(fixture(t, "godex_info-btc-xmr-1000usd"), 0.02129); q.Outcome != OutcomeOK || q.OutAmount != 2.55762742 || !q.FeesIncomplete {
		t.Fatalf("godex: %+v", q)
	}
	// 200 with amount "0" below min_amount 0.004 BTC: a refusal, not a zero.
	if q := parseGodex(fixture(t, "godex_info-btc-xmr-25usd"), 0.000532); q.Outcome != OutcomeRefused || q.Reason != ReasonBelowMin {
		t.Fatalf("godex min: %s %s", q.Outcome, q.Reason)
	}
	items, out, _ := parseFF(fixture(t, "fixedfloat_float-xml"))
	if out != OutcomeOK || len(items) == 0 {
		t.Fatal(out)
	}
	ref := refFromKraken(t)
	if q := quoteFF(QuoteRequest{Asset: "ZEC", Direction: Buy, AmountUSD: 1000, Ref: ref}, items); q.Outcome != OutcomeOK || !q.Indicative {
		t.Fatalf("ff zec: %+v", q)
	}
	if q := quoteFF(QuoteRequest{Asset: "XMR", Direction: Buy, AmountUSD: 1000, Ref: ref}, items); q.Outcome != OutcomeNotListed {
		t.Fatalf("ff xmr: %s", q.Outcome)
	}
}
