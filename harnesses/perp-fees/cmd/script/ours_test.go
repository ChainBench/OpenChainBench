package main

import (
	"testing"
)

func TestOursBuildQuotesRequiresPositivePool(t *testing.T) {
	_, err := oursBuildQuotes(oursMarketItem{Pool: 0, LongPct: 60}, 1000)
	if err == nil {
		t.Fatal("expected error when pool <= 0")
	}
}

func TestOursBuildQuotesBalancingFeeAndApply(t *testing.T) {
	m := oursMarketItem{
		Address: oursMarkets["ETH"],
		Pool:    100000,
		LongPct: 60,
	}
	quotes, err := oursBuildQuotes(m, 1000)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	q, ok := quotes[1000]
	if !ok {
		t.Fatal("missing $1,000 quote")
	}
	if q.Costs.LongFee != oursStandardFeeBps || q.Costs.ShortFee != oursBalancingFeeBps {
		t.Fatalf("unexpected fees: long=%v short=%v", q.Costs.LongFee, q.Costs.ShortFee)
	}
	var s PerpSample
	applyOracleQuotes(&s, 1000, quotes)
	if s.TakerFeeBps != (oursStandardFeeBps+oursBalancingFeeBps)/2 {
		t.Fatalf("unexpected TakerFeeBps: %v", s.TakerFeeBps)
	}
}
