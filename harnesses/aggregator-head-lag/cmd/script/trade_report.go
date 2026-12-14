package main

import (
	"bytes"
	"encoding/json"
	"math"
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
	rejectDecodeError         rejection = "decode_error"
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
	priceUSD    float64
	valueUSD    float64
	maker       string
	venue       string
	side        string
	undecodable bool
}

type reportObs struct {
	aggregator string
	at         time.Time
	report     tradeReport
}

func newTradeReport(pricesUSD []flexFloat, valueUSD flexFloat, maker, venue, side flexString) tradeReport {
	r := tradeReport{
		priceUSD: volatileLegPrice(pricesUSD),
		valueUSD: float64(valueUSD),
		maker:    normalizeMaker(maker.text),
		venue:    strings.TrimSpace(venue.text),
		side:     strings.ToLower(strings.TrimSpace(side.text)),
	}
	r.undecodable = maker.undecoded || venue.undecoded || side.undecoded ||
		math.IsNaN(r.priceUSD) || math.IsNaN(r.valueUSD)
	return r
}

func volatileLegPrice(pricesUSD []flexFloat) float64 {
	highest := 0.0
	for _, p := range pricesUSD {
		highest = math.Max(highest, float64(p))
	}
	return highest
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
	case r.undecodable:
		return rejectDecodeError
	case r.priceUSD <= 0:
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
	if !v.corroborated(aggregator, func(o tradeReport) bool { return withinTolerance(r.priceUSD, o.priceUSD) }) {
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

func absentJSON(s string) bool {
	return s == "" || s == "null"
}

type flexFloat float64

func (f *flexFloat) UnmarshalJSON(b []byte) error {
	s := string(bytes.Trim(b, `"`))
	if absentJSON(s) {
		return nil
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsInf(v, 0) {
		v = math.NaN()
	}
	*f = flexFloat(v)
	return nil
}

type flexString struct {
	text      string
	undecoded bool
}

func (f *flexString) UnmarshalJSON(b []byte) error {
	if string(b) == "null" {
		return nil
	}
	var s string
	if json.Unmarshal(b, &s) != nil {
		*f = flexString{undecoded: true}
		return nil
	}
	*f = flexString{text: s}
	return nil
}

type flexBool struct {
	set       bool
	value     bool
	undecoded bool
}

func (f *flexBool) UnmarshalJSON(b []byte) error {
	s := strings.ToLower(string(bytes.Trim(b, `"`)))
	switch {
	case s == "true" || s == "1":
		*f = flexBool{set: true, value: true}
	case s == "false" || s == "0":
		*f = flexBool{set: true, value: false}
	case !absentJSON(s):
		*f = flexBool{undecoded: true}
	}
	return nil
}

func (f flexBool) side() flexString {
	switch {
	case f.undecoded:
		return flexString{undecoded: true}
	case !f.set:
		return flexString{}
	case f.value:
		return flexString{text: "buy"}
	}
	return flexString{text: "sell"}
}
