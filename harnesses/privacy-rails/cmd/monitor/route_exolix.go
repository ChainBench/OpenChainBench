package main

import (
	"context"
	"net/url"
	"strings"
	"time"
)

// Exolix: instant exchange, no account. XMR only: on 2026-12-24 its
// currency search returned no ZEC and every ZEC pair answered 422 "Such
// exchange pair is not available", so ZEC cells are probed and read as not
// listed. Floating rate (the fixed rate adds the provider's margin for the
// guarantee and is a different product). toAmount is all-in.
// Below its minimum it answers 200 with toAmount 0 and a message: that is
// a refusal, never a zero.
// Incident: 2026-05-28, a researcher showed partners' swap history could be
// dumped (methodology has the source).

const exolixRate = "https://exolix.com/api/v2/rate"

type Exolix struct{}

func (*Exolix) Slug() string          { return "exolix" }
func (*Exolix) Cohort() Cohort        { return CohortNoAccount }
func (*Exolix) Budget() time.Duration { return 2 * time.Second }
func (*Exolix) Cells() []Cell {
	return []Cell{{"XMR", Buy}, {"XMR", Sell}, {"ZEC", Buy}, {"ZEC", Sell}}
}

func (e *Exolix) Quote(ctx context.Context, req QuoteRequest) Quote {
	from, to, unit := "BTC", req.Asset, "BTC"
	if req.Direction == Sell {
		from, to, unit = req.Asset, "BTC", req.Asset
	}
	amt, ok := sizeIn(req, unit)
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	q := url.Values{}
	q.Set("coinFrom", from)
	q.Set("networkFrom", from)
	q.Set("coinTo", to)
	q.Set("networkTo", to)
	q.Set("amount", strconvF(amt))
	q.Set("rateType", "float")
	return parseExolix(doJSON(ctx, "GET", exolixRate+"?"+q.Encode(), nil, nil), amt)
}

func parseExolix(r HTTPResult, amt float64) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason}
	}
	var body struct {
		ToAmount float64 `json:"toAmount"`
		Message  string  `json:"message"`
		Error    string  `json:"error"` // 422 answers carry the reason here
	}
	if decode(r, &body) != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	if body.Message == "" {
		body.Message = body.Error
	}
	m := strings.ToLower(body.Message)
	switch {
	case strings.Contains(m, "pair is not available"):
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	case body.Message != "" || r.Status >= 400 || body.ToAmount <= 0:
		if body.Message == "" {
			return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
		}
		return Quote{Outcome: OutcomeRefused, Reason: instantReason(body.Message)}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: amt, OutAmount: body.ToAmount}
}
