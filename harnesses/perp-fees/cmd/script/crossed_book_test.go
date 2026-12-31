package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func serveJSON(t *testing.T, routes map[string]string) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for path, body := range routes {
			if strings.Contains(r.URL.Path, path) {
				_, _ = fmt.Fprint(w, body)
				return
			}
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func lighterSample(t *testing.T, bid, ask string) PerpSample {
	t.Helper()
	const level = `[{"price":"%s","remaining_base_amount":"1000"}]`
	return fetchLighter(
		VenueConfig{Slug: "lighter", Asset: "ETH", NotionalUSD: 1000},
		serveJSON(t, map[string]string{
			"orderBookDetails": `{"order_book_details":[{"symbol":"ETH","market_id":0,` +
				`"market_type":"perp","status":"active","taker_fee":"0","maker_fee":"0"}]}`,
			"orderBookOrders": fmt.Sprintf(`{"bids":`+level+`,"asks":`+level+`}`, bid, ask),
		}),
	)
}

func paradexSample(t *testing.T, bid, ask string) PerpSample {
	t.Helper()
	return fetchParadex(
		VenueConfig{Slug: "paradex", Asset: "ETH", NotionalUSD: 1000},
		serveJSON(t, map[string]string{
			"markets": `{"results":[{"symbol":"ETH-USD-PERP","fee_config":{"interactive_fee":` +
				`{"taker_fee":{"fee":"0"},"maker_fee":{"fee":"0"}}}}]}`,
			"orderbook": fmt.Sprintf(`{"bids":[["%s","1000"]],"asks":[["%s","1000"]]}`, bid, ask),
			"funding":   `{"results":[]}`,
		}),
	)
}

func TestFetchBookVenue_CrossedBook(t *testing.T) {
	venues := map[string]func(t *testing.T, bid, ask string) PerpSample{
		"lighter": lighterSample,
		"paradex": paradexSample,
	}
	for name, sample := range venues {
		t.Run(name, func(t *testing.T) {
			open := sample(t, "1999", "2001")
			if open.Err != "" || !near(open.AllInBps, 5) {
				t.Fatalf("err=%q all_in=%v, want 5 bps on an open book", open.Err, open.AllInBps)
			}
			crossed := sample(t, "2001", "1999")
			if crossed.ErrType != errTypeOther || len(crossed.Tiers) != 0 || crossed.AllInBps != 0 {
				t.Errorf("sample = %+v, want a rejected reading", crossed)
			}
		})
	}
}
