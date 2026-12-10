package main

import (
	"strings"
	"testing"
)

func gtradeTerms(venue, market string, lev, thresholdPct, feePct float64) venueTerms {
	return venueTerms{
		venue: venue, market: market, maxLev: lev, minLev: lev,
		maintenance: func(l float64) float64 { return (100 - thresholdPct) / 100 / l },
		costPerLeg:  feePct, forfeitsAll: true,
	}
}

func fixtureHighLeverageTerms() []venueTerms {
	papertrade := func(market string, buffer float64) venueTerms {
		return venueTerms{
			venue: "papertrade", market: market, maxLev: 1000, minLev: 1,
			maintenance: func(float64) float64 { return buffer }, forfeitsAll: true,
		}
	}
	return []venueTerms{
		gtradeTerms("gains", "BTC", 500, 80, 0.02),
		gtradeTerms("gains", "ETH", 500, 80, 0.02),
		gtradeTerms("gains", "BTC", 200, 75, 0.035),
		gtradeTerms("nova", "BTC", 500, 80, 0.02),
		gtradeTerms("nova", "ETH", 500, 80, 0.02),
		gtradeTerms("nova", "BTC", 1000, 80, 0.01),
		papertrade("BTC", 476_041_580_087_574/1e18),
		papertrade("ETH", 481_304_050_180_130/1e18),
	}
}

func TestHighLeverageEV_MatchesPerpCostTool(t *testing.T) {
	cases := []struct {
		id, market string
		lev, move  float64
		want       float64
	}{
		{"papertrade", "BTC", 500, 0.002, -22.290305559406587},
		{"gains-x500", "BTC", 500, 0.002, -32.5365306782399},
		{"nova-x500", "ETH", 500, 0.001, -29.09090909090909},
		{"aster-shield-profit", "BTC", 500, 0.002, -25.474294117647066},
		{"aster-shield-flat", "ETH", 1000, 0.005, -70.20862831858406},
		{"moon", "BTC", 1000, 0.002, -7.666666666666668},
		{"nova-x1000", "BTC", 1000, 0.002, -35.38461538461538},
		{"papertrade", "ETH", 1000, 0.005, -51.46546708650337},
	}
	products := map[string]highLeverageProduct{}
	for _, p := range highLeverageProducts(fixtureHighLeverageTerms()) {
		products[p.id+"|"+p.market] = p
	}
	for _, c := range cases {
		p, ok := products[c.id+"|"+c.market]
		if !ok {
			t.Fatalf("%s %s: product missing", c.id, c.market)
		}
		got, ok := p.expectedResultPct(c.lev, c.move)
		if !ok {
			t.Fatalf("%s %s %.0fx: not open", c.id, c.market, c.lev)
		}
		approx(t, c.id+" "+c.market, got, c.want, 1e-9)
	}
}

func TestPublishHighLeverageEV_OnlyOpenProducts(t *testing.T) {
	publishHighLeverageEV(fixtureHighLeverageTerms())
	published := func(key string) bool {
		parts := strings.Split(key, "|")
		return perpHighLeverageEVPct.DeleteLabelValues(parts...)
	}
	for _, key := range []string{
		"gains-x500|BTC|500x-tp020", "gains-x500|BTC|all", "nova-x1000|BTC|1000x-tp010",
		"aster-shield-flat|ETH|all", "moon|ETH|1000x-tp050", "papertrade|ETH|500x-tp010",
	} {
		if !published(key) {
			t.Errorf("%s: not published", key)
		}
	}
	for _, key := range []string{
		"gains-x500|BTC|1000x-tp020", "nova-x1000|BTC|500x-tp020", "gains-x200|BTC|all", "nova-x1000|ETH|all",
	} {
		if published(key) {
			t.Errorf("%s: published for a product that cannot open there", key)
		}
	}
}
