package main

import (
	"bufio"
	"errors"
	"os"
	"strings"
)

// Config holds runtime configuration for the token-quote-coverage harness.
type Config struct {
	MonitorRegion string
	LogsToken     string
	MobulaAPIKey string
	RouteAPIKey  string // optional, Route (Robinhood only) is skipped without it
	CarbiumAPIKey string // optional, Carbium (Solana only) is skipped without it
}

func loadEnv() (*Config, error) {
	loadDotEnv()

	c := &Config{
		MonitorRegion: strings.TrimSpace(os.Getenv("MONITOR_REGION")),
		LogsToken:     strings.TrimSpace(os.Getenv("LOGS_TOKEN")),
		MobulaAPIKey: strings.TrimSpace(os.Getenv("MOBULA_API_KEY")),
		RouteAPIKey:  strings.TrimSpace(os.Getenv("ROUTE_API_KEY")),
		CarbiumAPIKey: strings.TrimSpace(os.Getenv("CARBIUM_API_KEY")),
	}
	if c.MonitorRegion == "" {
		c.MonitorRegion = "eu-west"
	}
	if c.MobulaAPIKey == "" {
		return nil, errors.New("MOBULA_API_KEY is required")
	}
	return c, nil
}

// loadDotEnv loads a .env file from cwd if present (local dev convenience).
func loadDotEnv() {
	f, err := os.Open(".env")
	if err != nil {
		return
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.Index(line, "=")
		if idx < 0 {
			continue
		}
		k := strings.TrimSpace(line[:idx])
		v := strings.TrimSpace(line[idx+1:])
		v = strings.Trim(v, `"'`)
		if os.Getenv(k) == "" {
			os.Setenv(k, v)
		}
	}
}
