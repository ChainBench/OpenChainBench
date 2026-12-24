// Command monitor is the privacy-rails harness: read-only probes of every
// automatable route to buy or sell Monero and Zcash, for OpenChainBench
// benches 320 (monero-routes) and 321 (zcash-shielded-routes).
//
// Read-only by construction. It asks for quotes, order books, offer lists,
// status pages and public explorer data. It holds no key that can move
// funds, signs nothing and never calls an endpoint that creates an order or
// a deposit address; where a quote endpoint would, the route uses the API's
// own dry-run mode or is not probed at all (see docs/methodology/
// privacy-routes.md).
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/prometheus/common/expfmt"
)

func logf(format string, args ...any) { log.Printf(format, args...) }

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatalf("config: %v", err)
	}
	reg := registerMetrics(cfg.Region)
	verifyDestinations(cfg)

	routes, books, zec, extras := buildRoutes(cfg)
	logf("privacy-rails: %d routes, %d books, %d zcash address probers; zec destinations ok=%v, xmr destinations ok=%v",
		len(routes), len(books), len(zec), cfg.zecChecksOK, cfg.xmrChecksOK)

	mux := http.NewServeMux()
	mux.Handle("/metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok\n")) })
	srv := &http.Server{Addr: cfg.MetricsAddr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("metrics server: %v", err)
		}
	}()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	s := &Scheduler{cfg: cfg, routes: routes, ref: NewRefBook(), books: books, zec: zec, extras: extras}
	maxCycles := 0
	if v := env("MAX_CYCLES", ""); v != "" {
		// Local runs: stop after N cycles.
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			log.Fatalf("MAX_CYCLES must be a positive integer")
		}
		maxCycles = n
	}
	for {
		s.RunCycle(ctx)
		logf("cycle %d done", s.cycle)
		if maxCycles > 0 && s.cycle >= maxCycles {
			break
		}
		sleepCtx(ctx, cfg.Tick)
		if ctx.Err() != nil {
			break
		}
	}
	if path := env("DUMP_METRICS", ""); path != "" {
		if err := dumpMetrics(reg, path); err != nil {
			logf("dump metrics: %v", err)
		}
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdown)
}

// dumpMetrics writes the registry in the text exposition format, for local
// runs that stop after MAX_CYCLES.
func dumpMetrics(reg *prometheus.Registry, path string) error {
	mfs, err := reg.Gather()
	if err != nil {
		return err
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	enc := expfmt.NewEncoder(f, expfmt.NewFormat(expfmt.TypeTextPlain))
	for _, mf := range mfs {
		if err := enc.Encode(mf); err != nil {
			return err
		}
	}
	return nil
}
