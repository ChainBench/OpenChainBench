package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/mobula/perp-markets/internal/collect"
	"github.com/mobula/perp-markets/internal/health"
	"github.com/mobula/perp-markets/internal/publish"
	"github.com/mobula/perp-markets/internal/venue"
)

const (
	readHeaderTimeout = 5 * time.Second
	shutdownTimeout   = 10 * time.Second
)

type Upstream func(venue, defaultURL string) string

type Config struct {
	Addr         string
	SnapshotFile string
	PollEvery    time.Duration
	PublishEvery time.Duration
	Policy       collect.Policy
	Upstream     Upstream
	Now          func() time.Time
}

type App struct {
	cfg       Config
	logger    *slog.Logger
	collector *collect.Collector
	metrics   *health.Metrics
	publisher *publish.Publisher
	handler   http.Handler
}

func New(cfg Config, logger *slog.Logger) *App {
	srcs := sources(venue.NewClient(), cfg.Upstream)
	reg := prometheus.NewRegistry()
	metrics := health.NewMetrics(reg, venueNames(srcs))
	publisher := publish.NewPublisher(cfg.SnapshotFile)
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
	mux.Handle("GET /v1/snapshot", publisher)
	return &App{
		cfg:    cfg,
		logger: logger,
		collector: collect.New(collect.Config{
			Sources:    srcs,
			Policy:     cfg.Policy,
			Now:        cfg.Now,
			Logger:     logger,
			OnFailure:  metrics.FetchFailed,
			OnFiltered: metrics.MarketsFiltered,
		}),
		metrics:   metrics,
		publisher: publisher,
		handler:   mux,
	}
}

func venueNames(srcs []collect.Source) []string {
	names := make([]string, 0, len(srcs))
	for _, src := range srcs {
		names = append(names, src.Name())
	}
	return names
}

func (a *App) Refresh(ctx context.Context) error {
	a.collector.PollAll(ctx)
	if ctx.Err() != nil {
		return nil
	}
	return a.publish()
}

func (a *App) publish() error {
	snap := a.collector.Snapshot()
	if err := a.publisher.Publish(snap); err != nil {
		return fmt.Errorf("publish snapshot: %w", err)
	}
	a.metrics.Observe(snap)
	return nil
}

func (a *App) Run(ctx context.Context) error {
	srv := &http.Server{Addr: a.cfg.Addr, Handler: a.handler, ReadHeaderTimeout: readHeaderTimeout}
	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.ListenAndServe() }()

	loopCtx, stopLoops := context.WithCancel(ctx)
	defer stopLoops()
	if err := a.Refresh(loopCtx); err != nil {
		a.logger.Error("first publish failed", "err", err)
	}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		a.collector.Run(loopCtx, a.cfg.PollEvery)
	}()
	go func() {
		defer wg.Done()
		a.publishEvery(loopCtx)
	}()

	var runErr error
	select {
	case <-ctx.Done():
	case err := <-serveErr:
		runErr = fmt.Errorf("http server: %w", err)
	}
	stopLoops()
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		runErr = errors.Join(runErr, fmt.Errorf("http shutdown: %w", err))
	}
	wg.Wait()
	return runErr
}

func (a *App) publishEvery(ctx context.Context) {
	ticker := time.NewTicker(a.cfg.PublishEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := a.publish(); err != nil {
				a.logger.Error("publish failed", "err", err)
			}
		}
	}
}
