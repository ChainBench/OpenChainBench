package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func serveWS(t *testing.T, subprotocols []string, session func(conn *websocket.Conn)) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{Subprotocols: subprotocols}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = conn.Close() }()
		session(conn)
	}))
	t.Cleanup(srv.Close)
	return "ws" + strings.TrimPrefix(srv.URL, "http")
}

func writeFrames(conn *websocket.Conn, frames ...string) error {
	for _, frame := range frames {
		if err := conn.WriteMessage(websocket.TextMessage, []byte(frame)); err != nil {
			return err
		}
	}
	return nil
}

func serveMobula(t *testing.T, frames ...string) *Config {
	t.Helper()
	url := serveWS(t, nil, func(conn *websocket.Conn) {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
		_ = writeFrames(conn, frames...)
	})
	return &Config{MobulaWSURL: url}
}

func TestMobulaFrameDecodeError(t *testing.T) {
	config := serveMobula(t, `pong`, `{"event":"pong"}`,
		`{"hash":"0xa","date":"1790963535000"}`)
	config.MonitorRegion = "mobula-frame-decode-test"
	decodeErrors := headLagErrors.WithLabelValues(
		"mobula", unknownChain, frameDecode, config.MonitorRegion)
	before := testutil.ToFloat64(decodeErrors)

	_ = connectAndMonitorMobula(config, make(chan struct{}))

	if got := testutil.ToFloat64(decodeErrors) - before; got != 1 {
		t.Errorf("mobula frame_decode errors = %v, want 1", got)
	}
}

func TestMobulaReadLimit(t *testing.T) {
	config := serveMobula(t, strings.Repeat("a", feedReadLimit+1))

	err := connectAndMonitorMobula(config, make(chan struct{}))

	if !errors.Is(err, websocket.ErrReadLimit) {
		t.Errorf("err = %v, want %v", err, websocket.ErrReadLimit)
	}
}

type feedDecoder struct {
	aggregator, chain string
	trade             func(raw []byte, region string) bool
}

func TestFeedFrameDecode(t *testing.T) {
	birdeye := feedDecoder{"birdeye", "bnb", func(raw []byte, region string) bool {
		return len(birdeyeFrameTrades(raw, "bnb", region)) > 0
	}}
	mobula := feedDecoder{"mobula", unknownChain, func(raw []byte, region string) bool {
		var trade MobulaTradeEvent
		return decodeMobulaTrade(raw, &trade, region)
	}}
	fastTrade := feedDecoder{"mobula", unknownChain, func(raw []byte, region string) bool {
		var trade MobulaFastTradeEvent
		return decodeMobulaTrade(raw, &trade, region)
	}}
	metastreams := feedDecoder{"metastreams", unknownChain, func(raw []byte, region string) bool {
		_, _, ok := metastreamsFrameTrade(raw, region)
		return ok
	}}
	serialized := feedDecoder{"serialized", unknownChain, func(raw []byte, region string) bool {
		_, d := serializedEventTrade(raw, region)
		return d != nil
	}}
	gecko := feedDecoder{"geckoterminal", "bnb", func(raw []byte, region string) bool {
		_, ok := geckoSwap(raw, "bnb", region)
		return ok
	}}
	cases := []struct {
		name       string
		feed       feedDecoder
		wantTrade  bool
		wantErrors float64
		raw        string
	}{
		{"birdeye welcome", birdeye, false, 0, `{"type":"WELLCOME","data":{"id_1":"abc"}}`},
		{"birdeye ack", birdeye, false, 0, `{"type":"ACK","data":{"ack_id":"abc"}}`},
		{"birdeye gem changed", birdeye, false, 0,
			`{"type":"GEM_CHANGED","data":{"tokens":{"x":{"price":159.4}}}}`},
		{"birdeye price data", birdeye, false, 0,
			`{"type":"PRICE_DATA","data":[{"o":159.4,"c":159.6,"eventType":"ohlcv"}]}`},
		{"birdeye quoted block time", birdeye, false, 1,
			`{"type":"TXS_DATA","data":[{"txHash":"0xa","blockUnixTime":"1790963535"}]}`},
		{"birdeye bare NaN", birdeye, false, 1,
			`{"type":"TXS_DATA","data":[{"txHash":"0xa","tokenPrice":NaN}]}`},
		{"birdeye trade", birdeye, true, 0,
			`{"type":"TXS_DATA","data":[{"txHash":"0xa","blockUnixTime":1790963535}]}`},
		{"mobula bare pong", mobula, false, 0, `pong`},
		{"mobula json pong", mobula, false, 0, `{"event":"pong"}`},
		{"mobula quoted date", mobula, false, 1, `{"hash":"0xa","date":"1790963535000"}`},
		{"mobula trade", mobula, true, 0, `{"hash":"0xa","date":1790963535000}`},
		{"fast-trade quoted price", fastTrade, false, 1, `{"hash":"0xa","tokenPrice":"1.5"}`},
		{"fast-trade trade", fastTrade, true, 0,
			`{"hash":"0xa","date":1790963535000,"tokenPrice":1.5}`},
		{"metastreams ack", metastreams, false, 0, `{"type":"subscribed","id":"x","status":"ok"}`},
		{"metastreams error", metastreams, false, 0, `{"type":"error","message":"bad key"}`},
		{"metastreams numeric chain", metastreams, false, 1,
			`{"type":"update","data":{"chain":56,"txHash":"0xa"}}`},
		{"metastreams trade", metastreams, true, 0,
			`{"type":"update","data":{"chain":"bsc","txHash":"0xa"}}`},
		{"serialized pong", serialized, false, 0, `{"op":"pong"}`},
		{"serialized subscribed", serialized, false, 0,
			`{"op":"subscribed","id":"bnb","data":{"channel":"trades"}}`},
		{"serialized quoted at", serialized, false, 1,
			`{"op":"event","id":"bnb","data":{"txHash":"0xa","at":"1790963535000"}}`},
		{"serialized trade", serialized, true, 0,
			`{"op":"event","id":"bnb","data":{"txHash":"0xa","at":1790963535000}}`},
		{"gecko other event", gecko, false, 0, `{"type":"priceChange","data":{"price":"1"}}`},
		{"gecko quoted block time", gecko, false, 1,
			`{"type":"newSwap","data":{"block_timestamp":"1790963535000"}}`},
		{"gecko swap", gecko, true, 0,
			`{"type":"newSwap","data":{"block_timestamp":1790963535000,"tx_hash":"0xa"}}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			region := "frame-decode-" + tc.name
			decodeErrors := headLagErrors.WithLabelValues(
				tc.feed.aggregator, tc.feed.chain, frameDecode, region)
			before := testutil.ToFloat64(decodeErrors)

			got := tc.feed.trade([]byte(tc.raw), region)

			if got != tc.wantTrade {
				t.Errorf("decoded a trade = %v, want %v", got, tc.wantTrade)
			}
			if errs := testutil.ToFloat64(decodeErrors) - before; errs != tc.wantErrors {
				t.Errorf("frame_decode errors = %v, want %v", errs, tc.wantErrors)
			}
		})
	}
}
