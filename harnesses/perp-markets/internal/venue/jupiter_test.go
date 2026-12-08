package venue

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/mobula/perp-markets/internal/snapshot"
)

var jupiterMints = map[string]string{
	"So11111111111111111111111111111111111111112":  "SOL",
	"7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
	"3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC",
}

func jupiterFixtures(jlp string) func(r *http.Request) string {
	return func(r *http.Request) string {
		base := jupiterMints[r.URL.Query().Get("mint")]
		switch r.URL.Path {
		case "/jlp-info":
			return jlp
		case "/market-stats":
			return "jupiter_market_stats_" + base + ".json"
		case "/pool-info":
			return "jupiter_pool_info_" + base + ".json"
		}
		return ""
	}
}

func TestJupiterMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, jupiterFixtures("jupiter_jlp_info.json"))
	markets, err := NewJupiter(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if len(got) != 3 {
		t.Fatalf("got %d markets, want SOL, ETH and BTC", len(got))
	}
	btc := got["BTC"]
	if !near(btc.OpenInterestSplit.LongUsd, 231.31741869*47783.68710224) ||
		!near(btc.OpenInterestSplit.ShortUsd, 6600044.154477) || btc.OpenInterestUsd != nil {
		t.Fatalf("BTC = %+v, want locked WBTC at the mark long and USD short sizes", btc)
	}
	if btc.Funding != nil || btc.Carry.IntervalHours != 1 || !near(btc.Carry.LongRate, 0.000014) ||
		!near(btc.Carry.ShortRate, 0.000005) || !near(*btc.Volume24HUsd, 63481274.67) {
		t.Fatalf("BTC = %+v, want hourly borrow as carry and no funding", btc)
	}
}

func TestJupiterMissingCustodyIsDecode(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, jupiterFixtures("jupiter_market_stats_BTC.json"))
	_, err := NewJupiter(srv.Client(), srv.URL).Markets(context.Background())
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
		t.Fatalf("err = %v, want decode when jlp-info lacks a market's custody", err)
	}
}
