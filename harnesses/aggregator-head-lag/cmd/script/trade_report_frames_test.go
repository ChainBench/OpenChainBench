package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
)

const (
	bnbFixtureHash       = "0xe1967493267effb53cd9bb234d0ef1a9a7433e93f8d3147eb5831f617b3f70aa"
	bnbFixtureSigner     = "0xe0dbc2d44d6e2ccc86f47e0b61d7d864aeff60bb"
	bnbFixtureRouter     = "0x2fba633d7b9bfe947cfa7d2d86aef05014b41024"
	bnbFixtureWBNBUSD    = 450.0
	codexFixtureWBNBUSD  = 426.42095535
	codexFixtureValueUSD = 0.1045122293
)

func readFrame(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "bnb_trade", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func decodeFrame(t *testing.T, feed string) tradeReport {
	t.Helper()
	return decodeRaw(t, feed, readFrame(t, feed))
}

func decodeRaw(t *testing.T, feed string, raw []byte) tradeReport {
	t.Helper()
	switch feed {
	case "birdeye":
		return birdeyeFrameTrades(raw, "bnb", "frame-fixture-test")[0].report()
	case "okx":
		var f struct {
			Data json.RawMessage `json:"data"`
		}
		mustDecode(t, raw, &f)
		trades, _ := okxFrameTrades(f.Data)
		return trades[0].report()
	case "metastreams":
		_, trade, ok := metastreamsFrameTrade(raw, "frame-fixture-test")
		if !ok {
			t.Fatalf("metastreams frame did not decode: %s", raw)
		}
		return trade.report()
	case "serialized":
		_, d := serializedEventTrade(raw, "frame-fixture-test")
		if d == nil {
			t.Fatalf("serialized frame did not decode: %s", raw)
		}
		return d.report()
	case "mobula":
		var ev MobulaTradeEvent
		mustDecode(t, raw, &ev)
		return ev.report()
	case "codex":
		var p struct {
			Payload codexReportPayload `json:"payload"`
		}
		mustDecode(t, raw, &p)
		return p.Payload.Data.OnEventsCreated.Events[0].report()
	}
	t.Fatalf("no decoder for %s", feed)
	return tradeReport{}
}

func mustDecode(t *testing.T, raw []byte, v any) {
	t.Helper()
	if err := json.Unmarshal(raw, v); err != nil {
		t.Fatal(err)
	}
}

func TestLiveFramesDecodeToTradeReports(t *testing.T) {
	cases := []struct {
		feed     string
		maker    string
		venue    string
		side     string
		priceUSD float64
		valueUSD float64
	}{
		{"birdeye", bnbFixtureSigner, "PancakeSwap", "sell", bnbFixtureWBNBUSD, 36.27969920058555},
		{"okx", bnbFixtureRouter, "PancakeSwap V3", "sell", bnbFixtureWBNBUSD, 36.2630088699202},
		{
			"metastreams", bnbFixtureRouter, "pancake_v3", "sell",
			bnbFixtureWBNBUSD, 36.26210282087928,
		},
		{"serialized", bnbFixtureSigner, "", "buy", bnbFixtureWBNBUSD, 36.2798835891954},
		{"mobula", "", "", "sell", bnbFixtureWBNBUSD, 36.281096815862185},
		{
			"codex", "0xbf2eca107b9818f117bed2f3a9af05b120af5118", "PancakeSwap", "buy",
			codexFixtureWBNBUSD, codexFixtureValueUSD,
		},
	}
	for _, tc := range cases {
		t.Run(tc.feed, func(t *testing.T) {
			r := decodeFrame(t, tc.feed)
			if r.maker != tc.maker || r.venue != tc.venue || r.side != tc.side {
				t.Errorf("maker/venue/side = %q/%q/%q, want %q/%q/%q", r.maker, r.venue, r.side, tc.maker, tc.venue, tc.side)
			}
			if !withinTolerance(r.valueUSD, tc.valueUSD) {
				t.Errorf("valueUSD = %v, want %v", r.valueUSD, tc.valueUSD)
			}
			if !withinTolerance(r.priceUSD, tc.priceUSD) {
				t.Errorf("priceUSD = %v, want the WBNB leg near %v", r.priceUSD, tc.priceUSD)
			}
		})
	}
}

func TestLiveBNBTradeVerdicts(t *testing.T) {
	const region = "live-frame-test"
	withPoolTrades(t, func(p *refClock) { p.observe("bnb", bnbFixtureHash, time.Now()) })
	b := newTestBook()
	trustMakers(b, "bnb", "birdeye", "serialized")
	for range makerAuditMinSamples {
		b.audit.record("okx", "bnb", false)
		b.audit.record("metastreams", "bnb", false)
	}
	t0 := time.Now()
	order := []string{"metastreams", "okx", "mobula", "serialized", "birdeye"}
	for i, feed := range order {
		at := t0.Add(time.Duration(i) * 10 * time.Millisecond)
		b.observe(feed, "bnb", region, bnbFixtureHash, at, 0)
		b.report(feed, "bnb", region, bnbFixtureHash, at, decodeFrame(t, feed))
	}
	b.resolve(t0.Add(raceWindow + time.Second))

	want := map[string]rejection{
		"metastreams": rejectMakerNotSigner,
		"okx":         rejectMakerNotSigner,
		"mobula":      rejectMissingMaker,
		"serialized":  rejectMissingVenue,
		"birdeye":     reportComplete,
	}
	for feed, verdict := range want {
		if got := testutil.ToFloat64(headLagReportVerdict.WithLabelValues(feed, "bnb", region, string(verdict))); got != 1 {
			t.Errorf("%s: %s verdicts = %v, want 1", feed, verdict, got)
		}
	}
	complete := winnersOf(b.complete.history["bnb|"+region])
	if len(complete) != 1 || complete[0][0] != "birdeye" {
		t.Errorf("complete winners = %v, want [[birdeye]]", complete)
	}
	raw := winnersOf(b.raw.history["bnb|"+region])
	if len(raw) != 1 || raw[0][0] != "metastreams" {
		t.Errorf("raw winners = %v, want [[metastreams]]", raw)
	}
}

func TestMetastreamsFrame_TradeShapeChange(t *testing.T) {
	raw := []byte(`{"type":"update","channel":"spot.fastSwaps","data":{"txHash":"` + bnbFixtureHash + `","dex":"pancake_v3","trade":{"price":"449.7","value":["36.2"]}}}`)
	_, trade, ok := metastreamsFrameTrade(raw, "frame-fixture-test")
	if !ok {
		t.Fatal("frame did not decode")
	}
	if trade.TxHash != bnbFixtureHash {
		t.Errorf("txHash = %q, want %q", trade.TxHash, bnbFixtureHash)
	}
	if got := trade.report().missing(); got != rejectDecodeError {
		t.Errorf("report verdict = %q, want %q", got, rejectDecodeError)
	}
}

func TestLiveFrames_FieldTypeChange(t *testing.T) {
	cases := []struct{ feed, field string }{
		{"birdeye", "owner"},
		{"birdeye", "volumeUSD"},
		{"birdeye", "source"},
		{"birdeye", "side"},
		{"okx", "userAddress"},
		{"okx", "isBuy"},
		{"okx", "dexName"},
		{"serialized", "maker"},
		{"mobula", "sender"},
		{"mobula", "type"},
		{"mobula", "tokenPrice"},
		{"metastreams", "dex"},
		{"metastreams", "sender"},
		{"metastreams", "usd"},
		{"codex", "maker"},
		{"codex", "exchangeName"},
		{"codex", "eventDisplayType"},
	}
	for _, tc := range cases {
		t.Run(tc.feed+"_"+tc.field, func(t *testing.T) {
			field := regexp.MustCompile(`"` + tc.field + `":\s*("[^"]*"|[-0-9.eE]+|true|false)`)
			raw := readFrame(t, tc.feed)
			loc := field.FindIndex(raw)
			if loc == nil {
				t.Fatalf("%s fixture has no %q", tc.feed, tc.field)
			}
			changed := slices.Concat(raw[:loc[0]], []byte(`"`+tc.field+`": {"changed": true}`), raw[loc[1]:])

			if got := decodeRaw(t, tc.feed, changed).missing(); got != rejectDecodeError {
				t.Errorf("verdict = %q, want %q", got, rejectDecodeError)
			}
		})
	}
}

func TestLiveFrames_FieldValueChange(t *testing.T) {
	cases := []struct {
		feed, field, value string
		want               rejection
	}{
		{"birdeye", "tokenPrice", `"Infinity"`, rejectDecodeError},
		{"birdeye", "tokenPrice", `null`, rejectMissingPrice},
		{"birdeye", "tokenPrice", `""`, rejectMissingPrice},
		{"okx", "isBuy", `null`, rejectMissingSide},
		{"codex", "exchangeName", `null`, rejectMissingVenue},
	}
	for _, tc := range cases {
		t.Run(tc.feed+"_"+tc.field+"_"+tc.value, func(t *testing.T) {
			field := regexp.MustCompile(`"` + tc.field + `":\s*("[^"]*"|[-0-9.eE]+|true|false)`)
			raw := readFrame(t, tc.feed)
			loc := field.FindIndex(raw)
			if loc == nil {
				t.Fatalf("%s fixture has no %q", tc.feed, tc.field)
			}
			changed := slices.Concat(raw[:loc[0]], []byte(`"`+tc.field+`": `+tc.value), raw[loc[1]:])

			if got := decodeRaw(t, tc.feed, changed).missing(); got != tc.want {
				t.Errorf("verdict = %q, want %q", got, tc.want)
			}
		})
	}
}
