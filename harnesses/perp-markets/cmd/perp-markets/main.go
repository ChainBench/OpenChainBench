package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/mobula/perp-markets/internal/app"
	"github.com/mobula/perp-markets/internal/collect"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg, err := configFromEnv()
	if err != nil {
		logger.Error("invalid configuration", "err", err)
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	logger.Info("perp-markets starting", "addr", cfg.Addr, "snapshot_file", cfg.SnapshotFile)
	if err := app.New(cfg, logger).Run(ctx); err != nil {
		logger.Error("perp-markets stopped", "err", err)
		os.Exit(1)
	}
}

func configFromEnv() (app.Config, error) {
	durations := map[string]time.Duration{
		"POLL_EVERY":    time.Minute,
		"PUBLISH_EVERY": 30 * time.Second,
		"FETCH_TIMEOUT": 20 * time.Second,
		"STALE_AFTER":   3 * time.Minute,
		"DROP_AFTER":    10 * time.Minute,
	}
	for key, def := range durations {
		d, err := durationEnv(key, def)
		if err != nil {
			return app.Config{}, err
		}
		durations[key] = d
	}
	if durations["DROP_AFTER"] < durations["STALE_AFTER"] {
		return app.Config{}, fmt.Errorf("DROP_AFTER %s is shorter than STALE_AFTER %s",
			durations["DROP_AFTER"], durations["STALE_AFTER"])
	}
	return app.Config{
		Addr:         stringEnv("METRICS_ADDR", ":2112"),
		SnapshotFile: stringEnv("SNAPSHOT_FILE", "/data/public/snapshot.json"),
		PollEvery:    durations["POLL_EVERY"],
		PublishEvery: durations["PUBLISH_EVERY"],
		Policy: collect.Policy{
			FetchTimeout: durations["FETCH_TIMEOUT"],
			StaleAfter:   durations["STALE_AFTER"],
			DropAfter:    durations["DROP_AFTER"],
		},
		Upstreams: app.Upstreams{
			Hyperliquid: stringEnv("HYPERLIQUID_URL", "https://api.hyperliquid.xyz"),
			Binance:     stringEnv("BINANCE_URL", "https://fapi.binance.com"),
			Bybit:       stringEnv("BYBIT_URL", "https://api.bybit.com"),
		},
		Now: time.Now,
	}, nil
}

func stringEnv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func durationEnv(key string, def time.Duration) (time.Duration, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return def, nil
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("%s=%q: want a positive duration such as 90s", key, raw)
	}
	return d, nil
}
