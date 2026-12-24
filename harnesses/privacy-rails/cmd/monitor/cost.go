package main

import (
	"errors"
)

// Cost is a quote turned into the bench's one comparable number.
type Cost struct {
	Bps      float64            // all-in, can be negative
	AddedBps map[string]float64 // by component, already inside Bps
	InUSD    float64
	OutUSD   float64
}

var errRefStale = errors.New("reference stale")

// computeCost values both legs at the same snapshot's reference mid:
//
//	buy:  in = InAmount of the counter-asset, out = OutAmount of the asset
//	sell: in = InAmount of the asset,         out = OutAmount of the counter
//
// then subtracts the fees the route's own quote left out, and reports
//
//	cost_bps = (in_usd - out_usd) / in_usd * 10_000
//
// A negative cost is a real reading (a maker paying above mid, a stale book
// on the other side) and is never clamped.
func computeCost(req QuoteRequest, q Quote) (Cost, error) {
	assetUSD, ok1 := req.Ref.Price(req.Asset)
	counterUSD, ok2 := req.Ref.Price(q.Counter)
	if !ok1 || !ok2 {
		return Cost{}, errRefStale
	}
	var in, out float64
	if req.Direction == Buy {
		in, out = q.InAmount*counterUSD, q.OutAmount*assetUSD
	} else {
		in, out = q.InAmount*assetUSD, q.OutAmount*counterUSD
	}
	if in <= 0 {
		return Cost{}, errors.New("nothing sent")
	}
	c := Cost{AddedBps: map[string]float64{}, InUSD: in}
	for _, f := range q.AddedFees {
		out -= f.USD
		c.AddedBps[f.Component] += f.USD / in * 1e4
	}
	c.OutUSD = out
	c.Bps = (in - out) / in * 1e4
	return c, nil
}

// sizeIn returns how many units of `unit` make AmountUSD at the snapshot.
func sizeIn(req QuoteRequest, unit string) (float64, bool) {
	p, ok := req.Ref.Price(unit)
	if !ok {
		return 0, false
	}
	return req.AmountUSD / p, true
}
