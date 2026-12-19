package main

// Fixtures hand-shaped from the Solana Tracker Datastream docs
// (docs.solanatracker.io/datastream/websockets/latesttokens): the join
// frame, the joined ack, and message frames carrying {token, pools}. No
// live calls: the loopback server plays the latest-tokens room.

import (
	"context"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

// stLaunch is one emitted launch, for assertion.
type stLaunch struct {
	mint string
	sig  string
}

// stMessage builds one latest-room message frame.
func stMessage(mint, market, createdTx string) map[string]any {
	pools := []any{}
	if market != "" {
		pools = append(pools, map[string]any{"market": market})
	}
	return map[string]any{
		"type": "message",
		"room": "latest",
		"data": map[string]any{
			"token": map[string]any{
				"mint":     mint,
				"creation": map[string]any{"created_tx": createdTx},
			},
			"pools": pools,
		},
	}
}

// The join handshake, the pumpfun filter (first pool only), the decode
// error counter on a junk frame, and the arrival of a launch with its
// creation signature.
func TestSolanaTrackerJoinAndFilter(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close() // a hijacked conn is not closed by the handler returning
		var join map[string]string
		if err := conn.ReadJSON(&join); err != nil {
			t.Errorf("read join: %v", err)
			return
		}
		if join["type"] != "join" || join["room"] != "latest" {
			t.Errorf("join frame = %v, want type join room latest", join)
		}
		if err := conn.WriteJSON(map[string]string{"type": "joined", "room": "latest"}); err != nil {
			t.Errorf("write joined: %v", err)
			return
		}
		// A pump.fun launch: first pool is pumpfun, emits.
		if err := conn.WriteJSON(stMessage("mintA", "pumpfun", "sigA")); err != nil {
			t.Errorf("write message: %v", err)
			return
		}
		// A raydium launch: filtered out.
		if err := conn.WriteJSON(stMessage("mintR", "raydium", "sigR")); err != nil {
			t.Errorf("write message: %v", err)
			return
		}
		// No pools at all: filtered out.
		if err := conn.WriteJSON(stMessage("mintN", "", "sigN")); err != nil {
			t.Errorf("write message: %v", err)
			return
		}
		// A junk frame: one decode error, the socket stays up.
		if err := conn.WriteMessage(websocket.TextMessage, []byte("{not json")); err != nil {
			t.Errorf("write junk: %v", err)
			return
		}
		// A second pump.fun launch after the junk frame proves the
		// socket survived it.
		if err := conn.WriteJSON(stMessage("mintB", "pumpfun", "sigB")); err != nil {
			t.Errorf("write message: %v", err)
			return
		}
	})

	before := testutil.ToFloat64(decodeErrors.WithLabelValues("solanatracker", "undocumented"))
	var got []stLaunch
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = (&solanatrackerFeed{key: "k"}).protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, sig string) {
		got = append(got, stLaunch{mint: mint, sig: sig})
	})
	after := testutil.ToFloat64(decodeErrors.WithLabelValues("solanatracker", "undocumented"))

	want := []stLaunch{{"mintA", "sigA"}, {"mintB", "sigB"}}
	if len(got) != len(want) {
		t.Fatalf("launches = %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("launch %d = %+v, want %+v", i, got[i], want[i])
		}
	}
	if after-before != 1 {
		t.Errorf("decode errors = %v, want 1", after-before)
	}
}

// An error frame before the joined ack ends the session so the runner
// reconnects.
func TestSolanaTrackerErrorEndsSession(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		var join map[string]string
		if err := conn.ReadJSON(&join); err != nil {
			return
		}
		conn.WriteJSON(map[string]any{"type": "error", "data": "bad key"})
	})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := (&solanatrackerFeed{key: "k"}).protocol(ctx, dialTest(t, wsURL(t, srv)), func(string, time.Time, bool, string) {
		t.Errorf("unexpected launch on an error frame")
	})
	if err == nil {
		t.Errorf("error frame: protocol returned nil, want an error so the runner reconnects")
	}
}

// The filter unit: only a pumpfun first pool with a mint launches; a
// missing mint never launches even when the market matches.
func TestSolanaTrackerLaunchFilter(t *testing.T) {
	mk := func(mint, market string, pools int) solanaTrackerData {
		var d solanaTrackerData
		d.Token.Mint = mint
		for i := 0; i < pools; i++ {
			d.Pools = append(d.Pools, struct {
				Market string `json:"market"`
			}{Market: market})
		}
		return d
	}
	if _, _, ok := solanaTrackerLaunch(mk("mintA", "pumpfun", 1)); !ok {
		t.Errorf("pumpfun first pool: not a launch")
	}
	if _, _, ok := solanaTrackerLaunch(mk("mintR", "raydium", 1)); ok {
		t.Errorf("raydium first pool: launched, want filtered")
	}
	if _, _, ok := solanaTrackerLaunch(mk("mintN", "pumpfun", 0)); ok {
		t.Errorf("no pools: launched, want filtered")
	}
	if _, _, ok := solanaTrackerLaunch(mk("", "pumpfun", 1)); ok {
		t.Errorf("empty mint: launched, want filtered")
	}
}
