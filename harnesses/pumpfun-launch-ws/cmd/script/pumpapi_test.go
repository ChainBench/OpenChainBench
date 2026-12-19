package main

// Fixture frames hand-shaped from the PumpAPI data stream docs
// (pumpapi.io/stream): one flat JSON event per frame, no subscribe
// handshake, fields signature/action/pool/mint/block/txIndex/timestamp.
// No live calls: the loopback server plays the firehose.

import (
	"context"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestPumpapiFiltersFirehose(t *testing.T) {
	sig := "4AyCGuAPFwNi12ujksma4o23cPpPkGrQMYFf2LNiQPP88mer7vvBkv8fu8hmaNZKNDGXshqW6z89gFDUyfZNTRkJ"
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		// A swap on the pump pool: not a launch.
		conn.WriteJSON(map[string]any{"action": "swap", "pool": "pump", "mint": "swapMint11111111111111111111111111111111111", "signature": sig})
		// A create on another launchpad: not a pump.fun launch.
		conn.WriteJSON(map[string]any{"action": "create", "pool": "meteora-launchpad", "mint": "otherMint111111111111111111111111111111111111", "signature": sig})
		// A create on the pump pool with no mint: undecodable for scoring.
		conn.WriteJSON(map[string]any{"action": "create", "pool": "pump", "mint": "", "signature": sig})
		// The launch the feed exists for.
		conn.WriteJSON(map[string]any{"action": "create", "pool": "pump", "poolId": "BTipDscpUzLoumcBrbRVvnFfzBnrwgCnRH2ziDDFSon3", "mint": fixtureMint, "signature": sig, "txIndex": 735, "block": 388677942, "timestamp": 1766513012579})
	})
	before := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpapi", "undocumented"))
	var gotMint, gotSig string
	var at time.Time
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = (&pumpapiFeed{}).protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, stamp time.Time, replayed bool, sig string) {
		gotMint, gotSig, at = mint, sig, stamp
		if replayed {
			t.Errorf("firehose events are live reports, replayed = true")
		}
	})
	if gotMint != fixtureMint {
		t.Errorf("launch = %q, want %q (only create on pump with a mint passes)", gotMint, fixtureMint)
	}
	if gotSig != sig {
		t.Errorf("signature = %q, want the event's signature for the sampler", gotSig)
	}
	if d := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpapi", "undocumented")) - before; d != 0 {
		t.Errorf("decode_errors delta = %v, want 0", d)
	}
	if at.IsZero() || at.Before(start) || at.After(time.Now()) {
		t.Errorf("arrival stamp %v not within the harness window [%v, now]", at, start)
	}
}

// One undecodable frame must not drop a healthy socket, and the counter
// makes a protocol drift visible instead.
func TestPumpapiDecodeErrorContinues(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		conn.WriteMessage(websocket.TextMessage, []byte(`{"action":123,"pool":"pump","mint":"mintX"}`))
		conn.WriteJSON(map[string]any{"action": "create", "pool": "pump", "mint": "mintA", "signature": "sigA"})
	})
	before := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpapi", "undocumented"))
	var got []string
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = (&pumpapiFeed{}).protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, _ string) {
		got = append(got, mint)
	})
	if len(got) != 1 || got[0] != "mintA" {
		t.Errorf("launches = %v, want [mintA] (socket survived the bad frame)", got)
	}
	if d := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpapi", "undocumented")) - before; d != 1 {
		t.Errorf("decode_errors delta = %v, want 1", d)
	}
}
