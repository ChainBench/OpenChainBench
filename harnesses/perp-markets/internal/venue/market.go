package venue

import (
	"math"
	"strconv"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
	"github.com/mobula/perp-markets/internal/symbol"
)

type listing struct {
	venue       string
	venueSymbol string
	base        string
}

type contractPrices struct {
	mark float64
	bid  float64
	ask  float64
}

func newMarket(l listing, prices contractPrices) (snapshot.Market, bool) {
	return canonicalMarket(l, symbol.Resolve(l.base), prices)
}

func canonicalMarket(
	l listing,
	c symbol.Canonical,
	prices contractPrices,
) (snapshot.Market, bool) {
	if prices.mark <= 0 || c.Symbol == "" {
		return snapshot.Market{}, false
	}
	m := snapshot.Market{
		Venue:            l.venue,
		Symbol:           c.Symbol,
		VenueSymbol:      l.venueSymbol,
		UnitsPerContract: c.UnitsPerContract,
		MarkUsd:          prices.mark / c.UnitsPerContract,
	}
	if prices.bid > 0 && prices.ask >= prices.bid {
		m.Book = &snapshot.BookTop{
			BidUsd: prices.bid / c.UnitsPerContract,
			AskUsd: prices.ask / c.UnitsPerContract,
		}
	}
	return m, true
}

func fundingEvery(rate float64, interval time.Duration, next time.Time) *snapshot.Funding {
	f := &snapshot.Funding{Rate: rate, IntervalHours: interval.Hours()}
	if !next.IsZero() {
		utc := next.UTC()
		f.NextFundingAt = &utc
	}
	return f
}

func fundingWhenKnown(rate *float64, interval time.Duration, next time.Time) *snapshot.Funding {
	if rate == nil || interval <= 0 {
		return nil
	}
	return fundingEvery(*rate, interval, next)
}

func durationOf(v *float64, unit time.Duration) time.Duration {
	if v == nil {
		return 0
	}
	return time.Duration(*v * float64(unit))
}

func product(factors ...*float64) *float64 {
	total := 1.0
	for _, f := range factors {
		if f == nil {
			return nil
		}
		total *= *f
	}
	return &total
}

func indexBy[T any](rows []T, key func(T) string) map[string]T {
	out := make(map[string]T, len(rows))
	for _, r := range rows {
		out[key(r)] = r
	}
	return out
}

const carryPeriod = time.Hour

func hourlyCarry(longRate, shortRate float64) *snapshot.Carry {
	return &snapshot.Carry{
		IntervalHours: carryPeriod.Hours(),
		LongRate:      longRate,
		ShortRate:     shortRate,
	}
}

func openInterestSplit(
	venueSymbol string,
	long, short float64,
) (*snapshot.OpenInterestSplit, error) {
	if long < 0 || short < 0 {
		return nil, decodeError("%s: negative open interest %v/%v", venueSymbol, long, short)
	}
	return &snapshot.OpenInterestSplit{LongUsd: long, ShortUsd: short}, nil
}

type numbers struct {
	venueSymbol string
	err         error
}

func (n *numbers) required(field, raw string) float64 {
	v := n.optional(field, raw)
	if v == nil {
		n.fail(field, raw)
		return 0
	}
	return *v
}

func (n *numbers) optional(field, raw string) *float64 {
	if raw == "" || n.err != nil {
		return nil
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		n.fail(field, raw)
		return nil
	}
	return &v
}

func (n *numbers) fail(field, raw string) {
	if n.err == nil {
		n.err = decodeError("%s %s: not a finite number: %q", n.venueSymbol, field, raw)
	}
}

func unixMillis(ms int64) time.Time {
	if ms <= 0 {
		return time.Time{}
	}
	return time.UnixMilli(ms)
}

func usdOf(baseUnits *float64, mark float64) *float64 {
	if baseUnits == nil {
		return nil
	}
	usd := *baseUnits * mark
	return nonNegative(&usd)
}

func nonNegative(v *float64) *float64 {
	if v == nil || *v < 0 {
		return nil
	}
	return v
}
