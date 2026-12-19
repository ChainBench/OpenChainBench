package main

import (
	"os"
	"strings"
)

// config is the harness environment. Everything has a working default
// except the optional pumpdata keys; the harness starts keyless.
type config struct {
	// Ground truth Solana RPC. logsSubscribe rides RPC_WS_URL; the getSlot
	// poll and the getBlock backfill ride RPC_URL. The public mainnet-beta
	// endpoints answer and deliver but are rate limited; a dedicated
	// endpoint is the production path (README).
	rpcWS string
	rpc   string

	// Optional Yellowstone gRPC (gRPC-geyser) endpoint. When GRPC_URL is
	// set the ground truth runs the geyser stream instead of the logs
	// fallback; GRPC_TOKEN is the x-token the providers expect. The same
	// getBlock backfill covers the gaps either way.
	grpcURL   string
	grpcToken string

	// pumpdata.fun keys, all free and publicly obtainable at
	// pumpdata.fun/keys. Each row carries its own key: a free key holds one
	// socket and the server replaces the oldest connection with the newest.
	// A row without a key runs keyless in 15-minute sessions, but the free
	// tier allows one socket per caller IP, so a keyless deploy runs at
	// most one pumpdata row — the confirmed row by default. Shred needs a
	// key outright: keyless shred sessions are 15-minute previews with an
	// hour cooldown, too gappy to race.
	pumpdataKeyConfirmed string
	pumpdataKeyShred     string
	pumpdataKeyProcessed string

	// PumpPortal key, optional: the keyless subscribeNewToken stream is the
	// default; PUMPPORTAL_KEY, when set, rides the dial URL as ?api-key=.
	pumpportalKey string

	// Bitquery token, paid (bitquery.io/pricing). Without it the Bitquery
	// row drops; the remaining feeds are unaffected.
	bitqueryToken string

	// Solana Tracker Datastream key, paid (solanatracker.io/data-api).
	// Without it the Solana Tracker row drops; the remaining feeds are
	// unaffected.
	solanaTrackerKey string

	// Helius LaserStream endpoint, the unranked gRPC baseline. LaserStream
	// is wire-compatible with the open Yellowstone gRPC protocol
	// (helius.dev/docs/laserstream); mainnet access needs a Business plan
	// (helius.dev/pricing). Without LASERSTREAM_URL the baseline row drops;
	// the ranked feeds are unaffected.
	laserstreamURL string
	laserstreamKey string

	listenAddr string
}

func loadConfig() config {
	return config{
		rpcWS:                envDefault("RPC_WS_URL", "wss://api.mainnet-beta.solana.com"),
		rpc:                  envDefault("RPC_URL", "https://api.mainnet-beta.solana.com"),
		grpcURL:              strings.TrimSpace(os.Getenv("GRPC_URL")),
		grpcToken:            strings.TrimSpace(os.Getenv("GRPC_TOKEN")),
		pumpdataKeyConfirmed: strings.TrimSpace(os.Getenv("PUMPDATA_KEY_CONFIRMED")),
		pumpdataKeyShred:     strings.TrimSpace(os.Getenv("PUMPDATA_KEY_SHRED")),
		pumpdataKeyProcessed: strings.TrimSpace(os.Getenv("PUMPDATA_KEY_PROCESSED")),
		pumpportalKey:        strings.TrimSpace(os.Getenv("PUMPPORTAL_KEY")),
		bitqueryToken:        strings.TrimSpace(os.Getenv("BITQUERY_TOKEN")),
		solanaTrackerKey:     strings.TrimSpace(os.Getenv("SOLANATRACKER_KEY")),
		laserstreamURL:       strings.TrimSpace(os.Getenv("LASERSTREAM_URL")),
		laserstreamKey:       strings.TrimSpace(os.Getenv("LASERSTREAM_KEY")),
		listenAddr:           envDefault("LISTEN_ADDR", ":2117"),
	}
}

func envDefault(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}
