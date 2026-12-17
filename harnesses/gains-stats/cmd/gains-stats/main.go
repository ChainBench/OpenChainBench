package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/app"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/health"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/publish"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/rpc"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/store"
)

const shutdownGrace = 10 * time.Second

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, logger); err != nil {
		logger.Error("gains-stats stopped", "err", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, logger *slog.Logger) error {
	every, err := time.ParseDuration(stringEnv("SWEEP_EVERY", "1h"))
	if err != nil {
		return fmt.Errorf("SWEEP_EVERY: %w", err)
	}
	chains := chain.All(os.Getenv)
	st, err := store.Open(stringEnv("STATE_FILE", "/data/state/gains-stats.json"))
	if err != nil {
		return err
	}
	sources := map[snapshot.ChainSlug]app.Source{}
	slugs := make([]snapshot.ChainSlug, 0, len(chains))
	for _, c := range chains {
		client, err := rpc.Dial(ctx, c.RPCURL, c.LogWindow)
		if err != nil {
			return fmt.Errorf("%s rpc: %w", c.Slug, err)
		}
		defer client.Close()
		sources[c.Slug] = client
		slugs = append(slugs, c.Slug)
	}
	reg := prometheus.NewRegistry()
	metrics := health.NewMetrics(reg, slugs)
	pub := publish.NewPublisher(stringEnv("HISTORY_FILE", "/data/public/history.json"))
	mux := http.NewServeMux()
	mux.Handle("/metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
	mux.Handle("/v1/history", pub)
	ln, err := (&net.ListenConfig{}).Listen(ctx, "tcp", stringEnv("METRICS_ADDR", ":2112"))
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	srv := &http.Server{Addr: ln.Addr().String(), Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.Serve(ln) }()
	logger.Info("gains-stats starting", "addr", srv.Addr, "chains", len(chains), "every", every)
	runErr := app.New(chains, sources, st, pub, metrics, logger, time.Now).Run(ctx, every)
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownGrace)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return errors.Join(runErr, err)
	}
	if err := <-serveErr; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return errors.Join(runErr, err)
	}
	return runErr
}

func stringEnv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
