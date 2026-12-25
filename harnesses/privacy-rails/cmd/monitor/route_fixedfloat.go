package main

import (
	"context"
	"encoding/xml"
	"strconv"
	"strings"
	"sync"
	"time"
)

// FixedFloat (ff.io): instant exchange, no account. Its keyless public feed
// (https://ff.io/rates/float.xml) publishes a rate per unit, the payout fee
// and the min/max per pair; amount-specific quotes need a key. So every
// cost here is labelled indicative and never ranked: it is the displayed
// rate applied to the amount, minus the published payout fee.
// XMR is inactive on FixedFloat (0 entries on 2026-12-24); ZEC is listed.

const ffFloatXML = "https://ff.io/rates/float.xml"

type ffItem struct {
	From   string `xml:"from"`
	To     string `xml:"to"`
	In     string `xml:"in"`
	Out    string `xml:"out"`
	ToFee  string `xml:"tofee"`
	MinAmt string `xml:"minamount"`
	MaxAmt string `xml:"maxamount"`
}

type FixedFloat struct {
	mu       sync.Mutex
	items    []ffItem
	cachedAt time.Time
	out      Outcome
	why      string
}

func (*FixedFloat) Slug() string          { return "fixedfloat" }
func (*FixedFloat) Cohort() Cohort        { return CohortNoAccount }
func (*FixedFloat) Budget() time.Duration { return 0 }
func (*FixedFloat) Cells() []Cell {
	return []Cell{{"XMR", Buy}, {"XMR", Sell}, {"ZEC", Buy}, {"ZEC", Sell}}
}

func parseFF(r HTTPResult) ([]ffItem, Outcome, string) {
	if r.Outcome != "" {
		return nil, r.Outcome, r.Reason
	}
	var doc struct {
		Items []ffItem `xml:"item"`
	}
	if err := xml.Unmarshal(r.Body, &doc); err != nil || len(doc.Items) == 0 {
		return nil, OutcomeOutage, ReasonBadBody
	}
	return doc.Items, OutcomeOK, ""
}

// ffNum reads "0.0001170000 ZEC" or "1".
func ffNum(s string) float64 {
	f := strings.Fields(s)
	if len(f) == 0 {
		return 0
	}
	v, _ := strconv.ParseFloat(f[0], 64)
	return v
}

func (f *FixedFloat) Quote(ctx context.Context, req QuoteRequest) Quote {
	f.mu.Lock()
	if !fresh(f.cachedAt, req.Ref) {
		r := doJSON(ctx, "GET", ffFloatXML, nil, map[string]string{"Accept": "application/xml"})
		f.items, f.out, f.why = parseFF(r)
		f.cachedAt = time.Now()
	}
	items, out, why := f.items, f.out, f.why
	f.mu.Unlock()
	if out != OutcomeOK {
		return Quote{Outcome: out, Reason: why}
	}
	return quoteFF(req, items)
}

func quoteFF(req QuoteRequest, items []ffItem) Quote {
	from, to, unit := "BTC", req.Asset, "BTC"
	if req.Direction == Sell {
		from, to, unit = req.Asset, "BTC", req.Asset
	}
	amt, ok := sizeIn(req, unit)
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	for _, it := range items {
		if it.From != from || it.To != to {
			continue
		}
		in, rate := ffNum(it.In), ffNum(it.Out)
		if in <= 0 || rate <= 0 {
			return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
		}
		if mn := ffNum(it.MinAmt); mn > 0 && amt < mn {
			return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
		}
		if mx := ffNum(it.MaxAmt); mx > 0 && amt > mx {
			return Quote{Outcome: OutcomeRefused, Reason: ReasonAboveMax}
		}
		got := amt/in*rate - ffNum(it.ToFee)
		if got <= 0 {
			return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
		}
		return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: amt, OutAmount: got, Indicative: true}
	}
	return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
}
