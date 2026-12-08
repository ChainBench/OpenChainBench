package main

import (
	"bytes"
	"strconv"
	"strings"
	"time"
)

const (
	reportTolerance = 0.02
	zeroEVMAddress  = "0x0000000000000000000000000000000000000000"
)

type rejection string

const (
	reportComplete            rejection = "complete"
	rejectNoReport            rejection = "no_report"
	rejectMissingPrice        rejection = "missing_price"
	rejectMissingValue        rejection = "missing_value"
	rejectMissingMaker        rejection = "missing_maker"
	rejectMissingVenue        rejection = "missing_venue"
	rejectMissingSide         rejection = "missing_side"
	rejectVenueMismatch       rejection = "venue_mismatch"
	rejectMakerUnverified     rejection = "maker_unverified"
	rejectMakerNotSigner      rejection = "maker_not_signer"
	rejectValueUncorroborated rejection = "value_uncorroborated"
	rejectPriceUncorroborated rejection = "price_uncorroborated"
)

type tradeReport struct {
	pricesUSD []float64
	valueUSD  float64
	maker     string
	venue     string
	side      string
}

type reportObs struct {
	aggregator string
	at         time.Time
	report     tradeReport
}

func newTradeReport(pricesUSD []float64, valueUSD float64, maker, venue, side string) tradeReport {
	prices := make([]float64, 0, len(pricesUSD))
	for _, p := range pricesUSD {
		if p > 0 {
			prices = append(prices, p)
		}
	}
	return tradeReport{
		pricesUSD: prices,
		valueUSD:  valueUSD,
		maker:     normalizeMaker(maker),
		venue:     strings.TrimSpace(venue),
		side:      strings.ToLower(strings.TrimSpace(side)),
	}
}

func normalizeMaker(m string) string {
	m = strings.TrimSpace(m)
	if !strings.HasPrefix(strings.ToLower(m), "0x") {
		return m
	}
	m = strings.ToLower(m)
	if m == zeroEVMAddress {
		return ""
	}
	return m
}

func venueKey(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (r tradeReport) missing() rejection {
	switch {
	case len(r.pricesUSD) == 0:
		return rejectMissingPrice
	case r.valueUSD <= 0:
		return rejectMissingValue
	case r.maker == "":
		return rejectMissingMaker
	case r.venue == "":
		return rejectMissingVenue
	case r.side == "":
		return rejectMissingSide
	}
	return ""
}

func withinTolerance(a, b float64) bool {
	return a > 0 && b > 0 && a/b-1 <= reportTolerance && b/a-1 <= reportTolerance
}

type tradeVerdict struct {
	venues     []string
	makerTrust map[string]rejection
	all        []reportObs
}

func (v tradeVerdict) judge(aggregator string, r tradeReport) rejection {
	if reason := r.missing(); reason != "" {
		return reason
	}
	if !v.venueMatches(r.venue) {
		return rejectVenueMismatch
	}
	if reason := v.makerTrust[aggregator]; reason != "" {
		return reason
	}
	if !v.corroborated(aggregator, func(o tradeReport) bool { return withinTolerance(r.valueUSD, o.valueUSD) }) {
		return rejectValueUncorroborated
	}
	if !v.corroborated(aggregator, func(o tradeReport) bool { return pricesOverlap(r.pricesUSD, o.pricesUSD) }) {
		return rejectPriceUncorroborated
	}
	return reportComplete
}

func (v tradeVerdict) venueMatches(venue string) bool {
	if len(v.venues) == 0 {
		return true
	}
	key := venueKey(venue)
	for _, want := range v.venues {
		if strings.Contains(key, want) {
			return true
		}
	}
	return false
}

func (v tradeVerdict) corroborated(aggregator string, agrees func(tradeReport) bool) bool {
	for _, o := range v.all {
		if o.aggregator != aggregator && agrees(o.report) {
			return true
		}
	}
	return false
}

func pricesOverlap(a, b []float64) bool {
	for _, x := range a {
		for _, y := range b {
			if withinTolerance(x, y) {
				return true
			}
		}
	}
	return false
}

func (v tradeVerdict) firstComplete(aggregator string) (time.Time, rejection) {
	first := rejectNoReport
	for _, o := range v.all {
		if o.aggregator != aggregator {
			continue
		}
		verdict := v.judge(aggregator, o.report)
		if verdict == reportComplete {
			return o.at, reportComplete
		}
		if first == rejectNoReport {
			first = verdict
		}
	}
	return time.Time{}, first
}

type flexFloat float64

func (f *flexFloat) UnmarshalJSON(b []byte) error {
	s := string(bytes.Trim(b, `"`))
	if v, err := strconv.ParseFloat(s, 64); err == nil {
		*f = flexFloat(v)
	}
	return nil
}

type flexBool struct {
	set   bool
	value bool
}

func (f *flexBool) UnmarshalJSON(b []byte) error {
	switch strings.ToLower(string(bytes.Trim(b, `"`))) {
	case "true", "1":
		*f = flexBool{set: true, value: true}
	case "false", "0":
		*f = flexBool{set: true, value: false}
	}
	return nil
}

func (f flexBool) side() string {
	switch {
	case !f.set:
		return ""
	case f.value:
		return "buy"
	}
	return "sell"
}
