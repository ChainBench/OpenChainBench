package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestMobulaFrameDecodeError(t *testing.T) {
	const region = "mobula-frame-decode-test"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
		_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"hash":"0xa","date":"1790963535000"}`))
	}))
	defer srv.Close()
	decodeErrors := headLagErrors.WithLabelValues("mobula", mobulaUnknownChain, frameDecode, region)
	before := testutil.ToFloat64(decodeErrors)

	config := &Config{MobulaWSURL: "ws" + strings.TrimPrefix(srv.URL, "http"), MonitorRegion: region}
	_ = connectAndMonitorMobula(config, make(chan struct{}))

	if got := testutil.ToFloat64(decodeErrors) - before; got != 1 {
		t.Errorf("mobula frame_decode errors = %v, want 1", got)
	}
}

func TestDecodeFeedFrame(t *testing.T) {
	const region = "birdeye-frame-decode-test"
	decodeErrors := headLagErrors.WithLabelValues("birdeye", "bnb", frameDecode, region)
	before := testutil.ToFloat64(decodeErrors)
	for name, raw := range map[string]string{
		"string block time": `{"type":"TXS_DATA","data":[{"txHash":"0xa","blockUnixTime":"1790963535"}]}`,
		"bare NaN":          `{"type":"TXS_DATA","data":[{"txHash":"0xa","tokenPrice":NaN}]}`,
	} {
		var f birdeyeFrame
		if decodeFeedFrame([]byte(raw), &f, "birdeye", "bnb", region) {
			t.Errorf("%s: decoded", name)
		}
	}
	var f birdeyeFrame
	if !decodeFeedFrame([]byte(`{"type":"TXS_DATA","data":[{"txHash":"0xa","blockUnixTime":1790963535}]}`), &f, "birdeye", "bnb", region) {
		t.Error("a well-formed frame did not decode")
	}
	if got := testutil.ToFloat64(decodeErrors) - before; got != 2 {
		t.Errorf("birdeye frame_decode errors = %v, want 2", got)
	}
}

func TestOKXFrameTrades_ChainIDAsNumber(t *testing.T) {
	if _, err := okxFrameTrades([]byte(`{"chainId":56,"txHash":"0xa"}`)); err == nil {
		t.Error("a numeric chainId decoded without an error")
	}
	if _, err := okxFrameTrades([]byte(`{"chainId":"56","dexName":"PancakeSwap"}`)); err != nil {
		t.Errorf("a frame without a hash is not a decode error: %v", err)
	}
}
