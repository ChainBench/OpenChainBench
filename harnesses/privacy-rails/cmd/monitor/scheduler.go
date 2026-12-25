package main

import (
	"context"
	"strconv"
	"sync"
	"time"
)

// One cycle: one reference snapshot, then every route in parallel, each
// route walking its own cells serially at its own budget. A route that hangs
// or fails costs only its own cells: it cannot delay or empty another
// route's.

type Scheduler struct {
	cfg    *Config
	routes []Route
	ref    *RefBook
	books  []BookRoute
	zec    []ZecAddressProber
	extras []func(ctx context.Context, ref *RefSnapshot)
	cycle  int
}

func amountLabel(a float64) string { return strconv.FormatFloat(a, 'f', -1, 64) }

func (s *Scheduler) RunCycle(ctx context.Context) {
	start := time.Now()
	snap := s.ref.Snapshot(ctx)
	var wg sync.WaitGroup
	for _, r := range s.routes {
		wg.Add(1)
		go func(r Route) {
			defer wg.Done()
			defer func() {
				if p := recover(); p != nil {
					logf("route %s panicked: %v", r.Slug(), p)
				}
			}()
			s.runRoute(ctx, r, snap)
		}(r)
	}
	for _, b := range s.books {
		wg.Add(1)
		go func(b BookRoute) {
			defer wg.Done()
			defer func() { _ = recover() }()
			s.runBook(ctx, b, snap)
		}(b)
	}
	if s.cfg.zecChecksOK && s.cycle%s.cfg.AddressProbeEvery == 0 {
		for _, z := range s.zec {
			wg.Add(1)
			go func(z ZecAddressProber) {
				defer wg.Done()
				defer func() { _ = recover() }()
				s.runZecAddresses(ctx, z, snap)
			}(z)
		}
	}
	for _, x := range s.extras {
		wg.Add(1)
		go func(x func(context.Context, *RefSnapshot)) {
			defer wg.Done()
			defer func() { _ = recover() }()
			x(ctx, snap)
		}(x)
	}
	wg.Wait()
	s.cycle++
	cycleSeconds.Set(time.Since(start).Seconds())
	lastCycleTS.Set(float64(time.Now().Unix()))
}

// listingRoutes price from a public offer list or rate feed read once per
// cycle and cached, not from a quote request: their Quote returns from memory,
// so a latency for them would be a measure of this process, not of the route.
var listingRoutes = map[string]bool{"basicswap": true, "eigenwallet": true, "retoswap": true, "fixedfloat": true}

func (s *Scheduler) runRoute(ctx context.Context, r Route, snap *RefSnapshot) {
	_, isBook := r.(*BookVenue)
	for _, cell := range r.Cells() {
		// A destination that failed its startup check must not reach a
		// route: its refusal would be about our config, not the route.
		// Order books need no destination and keep running.
		if !isBook && ((cell.Asset == "ZEC" && !s.cfg.zecChecksOK) || (cell.Asset == "XMR" && !s.cfg.xmrChecksOK)) {
			continue
		}
		under := 0.0 // largest rung under 100 bps, for the ladder lower bound
		seenOK := false
		for _, amt := range s.cfg.Amounts {
			if ctx.Err() != nil {
				return
			}
			req := QuoteRequest{Asset: cell.Asset, Direction: cell.Direction, AmountUSD: amt, Ref: snap}
			if cell.Asset == "ZEC" {
				req.Destination, req.RefundTo = s.cfg.ZecOrchardOnly, s.cfg.ZecTransparent
				if cell.Direction == Sell {
					req.Destination, req.RefundTo = s.cfg.EvmDestination, s.cfg.ZecTransparent
				}
			} else {
				req.Destination, req.RefundTo = s.cfg.XmrDestination, s.cfg.BtcRefund
				if cell.Direction == Sell {
					req.Destination, req.RefundTo = s.cfg.BtcRefund, s.cfg.XmrDestination
				}
			}
			c, cancel := context.WithTimeout(ctx, 25*time.Second)
			c, net := withNetTimer(c)
			q := r.Quote(c, req)
			cancel()
			cost, ok := record(r, req, q)
			// Latency of the route's API: only an answer that came over the
			// network (net.calls > 0, so not a refusal from a cached minimum
			// or pool status), and only a final ok or refusal (an ok whose
			// body could not be priced is an outage, never a latency). The
			// final call is the one timed: a cache refresh before it is not
			// part of answering this quote.
			answered := ok || q.Outcome == OutcomeRefused
			if !isBook && !listingRoutes[r.Slug()] && answered && net.calls > 0 {
				routeQuoteSeconds.WithLabelValues(r.Slug(), string(r.Cohort()), cell.Asset, string(cell.Direction)).Observe(net.last)
			}
			if ok {
				seenOK = true
				if cost.Bps < 100 && amt > under {
					under = amt
				}
			}
			sleepCtx(ctx, r.Budget())
		}
		if seenOK {
			routeMaxUnder1Pct.WithLabelValues(r.Slug(), string(r.Cohort()), cell.Asset, string(cell.Direction), "ladder").Set(under)
		} else {
			routeMaxUnder1Pct.DeleteLabelValues(r.Slug(), string(r.Cohort()), cell.Asset, string(cell.Direction), "ladder")
		}
	}
}

// record publishes one probe and returns its cost when it was an ok quote.
func record(r Route, req QuoteRequest, q Quote) (Cost, bool) {
	lv := []string{r.Slug(), string(r.Cohort()), req.Asset, string(req.Direction), amountLabel(req.AmountUSD)}
	out := q.Outcome
	var cost Cost
	if out == OutcomeOK {
		var err error
		cost, err = computeCost(req, q)
		switch {
		case err == errRefStale:
			out, q.Reason = OutcomeRefStale, ReasonRefStale
		case err != nil:
			out, q.Reason = OutcomeOutage, ReasonBadBody
		}
	}
	routeProbeTotal.WithLabelValues(append(lv, string(out))...).Inc()
	for _, o := range []Outcome{OutcomeOK, OutcomeRefused, OutcomeOutage, OutcomeNotListed, OutcomeRateLimited, OutcomeRefStale} {
		routeLastOutcome.WithLabelValues(append(lv, string(o))...).Set(boolGauge(o == out))
	}
	if out != OutcomeOK {
		routeReasonTotal.WithLabelValues(append(lv, string(out), boundReason(q.Reason))...).Inc()
		// A failed cell must not keep showing the last good cost.
		routeCostBps.DeleteLabelValues(lv...)
		routeAnnouncedSeconds.DeleteLabelValues(lv...)
		routeIndicative.DeleteLabelValues(lv...)
		routeFeesComplete.DeleteLabelValues(lv...)
		routeDestinationOK.DeleteLabelValues(lv...)
		routeAddedFeeBps.DeletePartialMatch(map[string]string{"route": lv[0], "asset": lv[2], "kind": lv[3], "bucket": lv[4]})
		return Cost{}, false
	}
	routeCostBps.WithLabelValues(lv...).Set(cost.Bps)
	routeAddedFeeBps.DeletePartialMatch(map[string]string{"route": lv[0], "asset": lv[2], "kind": lv[3], "bucket": lv[4]})
	for comp, v := range cost.AddedBps {
		routeAddedFeeBps.WithLabelValues(append(lv, comp)...).Set(v)
	}
	if q.HasAnnounce {
		routeAnnouncedSeconds.WithLabelValues(lv...).Set(q.AnnouncedS)
	} else {
		routeAnnouncedSeconds.DeleteLabelValues(lv...)
	}
	routeIndicative.WithLabelValues(lv...).Set(boolGauge(q.Indicative))
	routeFeesComplete.WithLabelValues(lv...).Set(boolGauge(!q.FeesIncomplete))
	if ok, known := destinationOK(r, req); known {
		routeDestinationOK.WithLabelValues(lv...).Set(boolGauge(ok))
	} else {
		routeDestinationOK.DeleteLabelValues(lv...)
	}
	return cost, true
}

func (s *Scheduler) runBook(ctx context.Context, b BookRoute, snap *RefSnapshot) {
	seen := map[string]bool{}
	for _, cell := range b.Cells() {
		if seen[cell.Asset] {
			continue
		}
		seen[cell.Asset] = true
		c, cancel := context.WithTimeout(ctx, 25*time.Second)
		bid, ask, out, _ := b.Depth(c, cell.Asset, snap)
		cancel()
		bookProbeTotal.WithLabelValues(b.Slug(), cell.Asset, string(out)).Inc()
		if out == OutcomeOK {
			bookDepth1Pct.WithLabelValues(b.Slug(), cell.Asset, "bid").Set(bid)
			bookDepth1Pct.WithLabelValues(b.Slug(), cell.Asset, "ask").Set(ask)
		} else {
			bookDepth1Pct.DeletePartialMatch(map[string]string{"route": b.Slug(), "asset": cell.Asset})
			routeMaxUnder1Pct.DeletePartialMatch(map[string]string{"route": b.Slug(), "asset": cell.Asset, "method": "book"})
		}
		sleepCtx(ctx, b.Budget())
	}
}

// runZecAddresses probes the transparent control FIRST. The shielded verdict
// is only published when the control was accepted in this same pass: a
// route refusing both is broken or refusing us, and that is not a statement
// about shielded payouts.
func (s *Scheduler) runZecAddresses(ctx context.Context, z ZecAddressProber, snap *RefSnapshot) {
	kinds := []struct{ kind, addr string }{
		{"transparent", s.cfg.ZecTransparent},
		{"orchard_only_ua", s.cfg.ZecOrchardOnly},
		{"ua_with_transparent", s.cfg.ZecUAWithTransparent},
		{"sapling_only", s.cfg.ZecSaplingOnly},
	}
	control := false
	orchard, orchardKnown, uaAccepted := false, false, false
	for i, k := range kinds {
		if k.addr == "" {
			continue
		}
		c, cancel := context.WithTimeout(ctx, 25*time.Second)
		acc, out, reason := z.AcceptsZecAddress(c, k.addr, snap)
		cancel()
		zecAddrProbeTotal.WithLabelValues(z.Slug(), k.kind, string(out), boundReason(reason)).Inc()
		if out == OutcomeOK {
			zecAddrAccepted.WithLabelValues(z.Slug(), k.kind).Set(boolGauge(acc))
		} else {
			zecAddrAccepted.DeleteLabelValues(z.Slug(), k.kind)
		}
		if i == 0 {
			control = out == OutcomeOK && acc
			if !control {
				// Without a working control nothing below is evidence, and
				// nothing from an earlier pass may stand in for it either.
				zecShieldedVerdict.DeleteLabelValues(z.Slug())
				zecAddrAccepted.DeletePartialMatch(map[string]string{"route": z.Slug()})
				setVerdict(z.Slug(), false, false)
				return
			}
		}
		if k.kind == "orchard_only_ua" && out == OutcomeOK {
			orchard, orchardKnown = acc, true
		}
		if k.kind == "ua_with_transparent" && out == OutcomeOK && acc {
			uaAccepted = true
		}
		sleepCtx(ctx, z.Budget())
	}
	// A route whose shielded addresses go through their own validator
	// (BitcoinVN's zecshielded method) needs a positive control on THAT
	// validator before an Orchard refusal means anything: the UA with a
	// transparent receiver accepted there shows the validator answers.
	if sv, ok := z.(SeparateShieldedValidator); ok && sv.SeparateShieldedValidator() && orchardKnown && !orchard && !uaAccepted {
		orchardKnown = false
	}
	if control && orchardKnown {
		zecShieldedVerdict.WithLabelValues(z.Slug()).Set(boolGauge(orchard))
		setVerdict(z.Slug(), orchard, true)
	} else {
		zecShieldedVerdict.DeleteLabelValues(z.Slug())
		setVerdict(z.Slug(), false, false)
	}
}

func sleepCtx(ctx context.Context, d time.Duration) {
	if d <= 0 {
		return
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}

// Shielded verdicts from the address probe, read by every ZEC buy cell.
var (
	verdictMu sync.Mutex
	verdicts  = map[string]bool{}
)

func setVerdict(route string, accepts, known bool) {
	verdictMu.Lock()
	defer verdictMu.Unlock()
	if known {
		verdicts[route] = accepts
	} else {
		delete(verdicts, route)
	}
}

// DocumentedShielded is implemented by routes with no address probe whose
// shielded payout is stated in their own documentation (cited at the route).
type DocumentedShielded interface {
	ShieldedPayout(asset string) (accepts, known bool)
}

// destinationOK says whether the cell delivers to the bench's destination
// class. Only a ZEC buy has a test: the coins must reach an Orchard-only
// address. A sell delivers the counter-asset, an XMR buy delivers XMR.
func destinationOK(r Route, req QuoteRequest) (bool, bool) {
	if req.Asset != "ZEC" || req.Direction != Buy {
		return true, true
	}
	if _, probed := r.(ZecAddressProber); probed {
		verdictMu.Lock()
		defer verdictMu.Unlock()
		v, ok := verdicts[r.Slug()]
		return v, ok
	}
	if d, ok := r.(DocumentedShielded); ok {
		return d.ShieldedPayout(req.Asset)
	}
	return false, false
}

// SeparateShieldedValidator is implemented by routes whose shielded
// destinations are validated by a different method than the transparent
// control.
type SeparateShieldedValidator interface {
	SeparateShieldedValidator() bool
}
