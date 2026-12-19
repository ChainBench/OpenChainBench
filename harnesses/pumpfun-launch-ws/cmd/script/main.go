package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
)

func main() {
	installLogCapture() // capture stdout into /logs ring buffer
	fmt.Println("=== pump.fun launch WebSocket race ===")
	fmt.Println("Bench № 319 — every pump.fun token launch that lands on Solana, which feeds reported it and how far behind the first report each one was.")
	fmt.Println()

	cfg := loadConfig()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// Cohort: the feeds that actually run. One pumpdata row per commitment
	// class — confirmed, processed, shred — each on its own key (a free key
	// holds one socket), plus PumpPortal and PumpAPI keyless. Rows a keyless
	// deploy cannot run are dropped with a printed reason. Every row runs the
	// same code path on the same clock; the spec ranks them within commitment
	// class, never across.
	rows, dropped := selectPumpdataRows(cfg.pumpdataKeyConfirmed, cfg.pumpdataKeyProcessed, cfg.pumpdataKeyShred)
	for _, d := range dropped {
		fmt.Printf("  (pumpdata feed dropped: %s)\n", d)
	}
	cohort := []feedKey{
		{provider: "pumpportal", commitment: "processed"},
		{provider: "pumpapi", commitment: "undocumented"},
	}
	var specs []feedSpec
	for _, r := range rows {
		cohort = append(cohort, feedKey{provider: "pumpdata", commitment: r.commitment})
		specs = append(specs, (&pumpdataStream{commitment: r.commitment, key: r.key}).spec())
	}
	if cfg.bitqueryToken != "" {
		cohort = append(cohort, feedKey{provider: "bitquery", commitment: "undocumented"})
		specs = append(specs, (&bitqueryFeed{token: cfg.bitqueryToken}).spec())
	} else {
		fmt.Printf("  (bitquery feed dropped: BITQUERY_TOKEN not set)\n")
	}
	if cfg.solanaTrackerKey != "" {
		cohort = append(cohort, feedKey{provider: "solanatracker", commitment: "undocumented"})
		specs = append(specs, (&solanatrackerFeed{key: cfg.solanaTrackerKey}).spec())
	} else {
		fmt.Printf("  (solanatracker feed dropped: SOLANATRACKER_KEY not set)\n")
	}
	if cfg.laserstreamURL != "" {
		cohort = append(cohort, feedKey{provider: laserstreamProvider, commitment: laserstreamCommitment})
	} else {
		fmt.Printf("  (laserstream baseline dropped: LASERSTREAM_URL not set)\n")
	}

	book := NewRaceBook(cohort, time.Now)

	// Ground truth: the Yellowstone gRPC stream when GRPC_URL is set, else
	// logsSubscribe live launches + getBlock backfill. The race book records
	// the ground truth gap windows so feeds are not charged for downtime it
	// could not see through.
	gtOut := make(chan gtLaunch, 64)
	gt := &chainGT{
		wsURL:     cfg.rpcWS,
		rpcURL:    cfg.rpc,
		grpcURL:   cfg.grpcURL,
		grpcToken: cfg.grpcToken,
		client:    &rpcClientImpl{httpURL: cfg.rpc},
		gaps:      book,
	}
	go gt.Run(ctx, gtOut)

	// Commitment sampler: validates what each feed claims to deliver by
	// reading the chain's confirmation status back for sampled, signature-
	// carrying reports. Same RPC client config as the ground truth.
	sampler := newCommitmentSampler(signatureStatusRPC(&rpcClientImpl{httpURL: cfg.rpc}))

	arrivals := make(chan arrival, 256)

	// Feed runners. Each one owns its reconnect loop and disconnect
	// accounting; zombie sockets are caught by each protocol's per-read
	// deadline. The race book is the only place their reports meet.
	var runners sync.WaitGroup
	startFeed := func(spec feedSpec) {
		r := feedRunner{
			spec: spec,
			book: book,
			discSec: func(k feedKey, secs float64) {
				feedDisconnectedSeconds.WithLabelValues(k.String()).Add(secs)
			},
			health: func(k feedKey, up bool) {
				v := 0.0
				if up {
					v = 1.0
				}
				feedHealth.WithLabelValues(k.String()).Set(v)
			},
		}
		runners.Add(1)
		go func() {
			defer runners.Done()
			runFeed(ctx, r, arrivals)
		}()
	}

	for _, s := range specs {
		startFeed(s)
	}
	startFeed((&pumpportalFeed{key: cfg.pumpportalKey}).spec())
	startFeed((&pumpapiFeed{}).spec())
	if cfg.laserstreamURL != "" {
		// The baseline is not a feedSpec: it rides gRPC, not a WebSocket, so
		// it gets its own runner with the same accounting.
		runners.Add(1)
		go func() {
			defer runners.Done()
			startLaserStream(ctx, cfg, book, arrivals)
		}()
	}

	if cfg.grpcURL != "" {
		fmt.Printf("Ground truth: Yellowstone gRPC stream via %s + getBlock backfill via %s\n", cfg.grpcURL, cfg.rpc)
	} else {
		fmt.Printf("Ground truth: logsSubscribe + getBlock backfill via %s\n", cfg.rpc)
	}
	fmt.Printf("Metrics server: %s/metrics\n\n", cfg.listenAddr)
	for _, k := range book.SortedCohort() {
		fmt.Printf("  feed %-28s commitment=%s\n", k.provider, k.commitment)
	}
	fmt.Println()

	go func() {
		if err := StartMetricsServer(cfg.listenAddr); err != nil {
			fmt.Printf("[fatal] metrics server: %v\n", err)
			os.Exit(1)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	go func() {
		s := <-sig
		fmt.Printf("\n[shutdown] received %v\n", s)
		cancel()
	}()

	// Score loop: consume ground truth, feed arrivals, and publish every
	// 30s. Publish is the only writer to the prometheus histograms and
	// gauges; counters are also written by the feed runners and the
	// commitment sampler (all prometheus handles are goroutine-safe).
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
loop:
	for {
		select {
		case l, ok := <-gtOut:
			if !ok {
				break loop
			}
			book.ObserveGT(l)
			launchesTotal.Inc()
		case a, ok := <-arrivals:
			if !ok {
				break loop
			}
			book.ObserveArrival(a.key, a.mint, a.at, a.replayed)
			sampler.maybe(ctx, a)
		case <-ticker.C:
			publish(book)
		case <-ctx.Done():
			break loop
		}
	}

	publish(book) // final pass so a shutdown is not blind
	cancel()
	runners.Wait()
	fmt.Printf("\n[shutdown] complete\n")
}

// publish drains one RaceBook pass into the prometheus registry.
func publish(book *RaceBook) {
	st := book.Publish()
	for k, vals := range st.LagVsFirst {
		for _, v := range vals {
			lagVsFirst.WithLabelValues(k.provider, k.commitment).Observe(v)
		}
	}
	for k, vals := range st.LagVsChain {
		for _, v := range vals {
			lagVsChain.WithLabelValues(k.provider, k.commitment).Observe(v)
		}
	}
	for k, pct := range st.CoveragePct {
		coveragePct.WithLabelValues(k.provider, k.commitment).Set(pct)
	}
	for k, pct := range st.FirstSharePct {
		firstSharePct.WithLabelValues(k.provider, k.commitment).Set(pct)
	}
	for k, n := range st.MissedNew {
		missedTotal.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
	for k, n := range st.MissedDiscNew {
		missedWhileDisconnected.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
	for k, n := range st.ExcludedNew {
		excludedDisconnect.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
	for k, n := range st.UnconfirmedNew {
		unconfirmedReports.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
	for k, n := range st.UnverifiableNew {
		unverifiableReports.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
	for k, n := range st.RecoveredNew {
		recoveredTotal.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
	for k, n := range st.GtLateNew {
		gtLateTotal.WithLabelValues(k.provider, k.commitment).Add(float64(n))
	}
}
