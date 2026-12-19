package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

// waitCounter polls a counter until it reaches want; sampled RPC reads run
// in goroutines, so the counter can trail the fetch signal by a moment.
func waitCounter(t *testing.T, c prometheus.Counter, want float64) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if testutil.ToFloat64(c) >= want {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("counter %v did not reach %v", testutil.ToFloat64(c), want)
}

// Deterministic one-in-ten sampling per feed, the shared rate limit, and
// drop-not-defer behaviour. The provider label is test-unique: the counters
// are package globals, so an order-independent assertion needs its own series.
func TestCommitmentSamplerOneInTen(t *testing.T) {
	sampled := make(chan string, 32)
	s := newCommitmentSampler(func(_ context.Context, sig string) (string, error) {
		sampled <- sig
		return "processed", nil
	})
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return base }

	k := feedKey{provider: "test-sample", commitment: "processed"}
	receiptCounter := commitmentAtReceipt.WithLabelValues("test-sample", "processed", "processed")
	rateDrops := commitmentSampleDropped.WithLabelValues("test-sample", "processed", "rate_limited")

	// Nine signature-carrying arrivals: nothing is sampled, nothing dropped.
	for i := 1; i <= 9; i++ {
		s.maybe(context.Background(), arrival{key: k, sig: fmt.Sprintf("sig%d", i)})
	}
	if n := len(sampled); n != 0 {
		t.Fatalf("%d samples after 9 arrivals, want 0", n)
	}
	// The 10th is sampled.
	s.maybe(context.Background(), arrival{key: k, sig: "sig10"})
	select {
	case sig := <-sampled:
		if sig != "sig10" {
			t.Errorf("sampled %q, want sig10", sig)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("10th arrival was not sampled")
	}
	waitCounter(t, receiptCounter, 1)

	// Arrivals 11-19: not sampled. The 20th hits the 500ms shared rate
	// limit at the same fake time: dropped, never deferred.
	for i := 11; i <= 19; i++ {
		s.maybe(context.Background(), arrival{key: k, sig: fmt.Sprintf("sig%d", i)})
	}
	s.maybe(context.Background(), arrival{key: k, sig: "sig20"})
	if n := testutil.ToFloat64(rateDrops); n != 1 {
		t.Errorf("rate_limited drops = %v, want 1", n)
	}
	select {
	case <-sampled:
		t.Fatal("rate-limited sample was deferred instead of dropped")
	case <-time.After(50 * time.Millisecond):
	}

	// Once the rate-limit window has passed, the next multiple of ten
	// samples again: 30 is the next one.
	base = base.Add(sampleMinSpan)
	for i := 21; i <= 29; i++ {
		s.maybe(context.Background(), arrival{key: k, sig: fmt.Sprintf("sig%d", i)})
	}
	s.maybe(context.Background(), arrival{key: k, sig: "sig30"})
	select {
	case sig := <-sampled:
		if sig != "sig30" {
			t.Errorf("sampled %q, want sig30", sig)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("30th arrival was not sampled after the rate-limit window passed")
	}
	waitCounter(t, receiptCounter, 2)
}

// Replayed arrivals are excluded by design and signature-less arrivals
// cannot be sampled; both are counted so an empty sample distribution is
// diagnosable instead of silent.
func TestCommitmentSamplerDropReasons(t *testing.T) {
	var mu sync.Mutex
	fetched := 0
	s := newCommitmentSampler(func(_ context.Context, _ string) (string, error) {
		mu.Lock()
		fetched++
		mu.Unlock()
		return "processed", nil
	})
	s.now = time.Now

	k := feedKey{provider: "test-drops", commitment: "shred"}
	s.maybe(context.Background(), arrival{key: k, sig: "sigA", replayed: true})
	s.maybe(context.Background(), arrival{key: k})
	mu.Lock()
	n := fetched
	mu.Unlock()
	if n != 0 {
		t.Errorf("fetch called %d times for unsampleable arrivals, want 0", n)
	}
	if n := testutil.ToFloat64(commitmentSampleDropped.WithLabelValues("test-drops", "shred", "replayed")); n != 1 {
		t.Errorf("replayed drops = %v, want 1", n)
	}
	if n := testutil.ToFloat64(commitmentSampleDropped.WithLabelValues("test-drops", "shred", "no_signature")); n != 1 {
		t.Errorf("no_signature drops = %v, want 1", n)
	}
}

// The getSignatureStatuses mapping: status passthrough, missing entries and
// nulls as "unknown", a failed transaction's status recorded as-is, RPC
// errors surfaced, and the request shape verified on the wire.
func TestSignatureStatusRPC(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Method string            `json:"method"`
			Params []json.RawMessage `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("decode request: %v", err)
		}
		if req.Method != "getSignatureStatuses" {
			t.Errorf("method = %q, want getSignatureStatuses", req.Method)
		}
		var sigs []string
		if len(req.Params) != 1 || json.Unmarshal(req.Params[0], &sigs) != nil || len(sigs) != 1 {
			t.Errorf("params = %s, want one signature array", req.Params)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch sigs[0] {
		case "sig-processed":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":42},"value":[{"slot":42,"err":null,"confirmationStatus":"processed"}]}}`)
		case "sig-null":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":42},"value":[null]}}`)
		case "sig-err":
			// A failed transaction still carries its confirmation status;
			// record it as-is (failure semantics belong to the race book).
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":42},"value":[{"slot":42,"err":{"InstructionError":[0,{"Custom":1}]},"confirmationStatus":"confirmed"}]}}`)
		case "sig-empty":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":42},"value":[]}}`)
		case "sig-weird":
			// A nonconforming node: the status must not leak into labels.
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":42},"value":[{"slot":42,"err":null,"confirmationStatus":"weird"}]}}`)
		case "sig-rpcerr":
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Invalid params"}}`)
		default:
			t.Errorf("unexpected signature %q", sigs[0])
		}
	}))
	t.Cleanup(srv.Close)

	fetch := signatureStatusRPC(&rpcClientImpl{httpURL: srv.URL})
	ctx := context.Background()
	for _, tc := range []struct{ sig, want string }{
		{"sig-processed", "processed"},
		{"sig-null", "unknown"},
		{"sig-err", "confirmed"},
		{"sig-empty", "unknown"},
		{"sig-weird", "unknown"},
	} {
		got, err := fetch(ctx, tc.sig)
		if err != nil || got != tc.want {
			t.Errorf("fetch(%q) = (%q, %v), want (%q, nil)", tc.sig, got, err, tc.want)
		}
	}
	if _, err := fetch(ctx, "sig-rpcerr"); err == nil {
		t.Error("RPC error must surface, got nil")
	}
}

// pumpdata create events carry the tx signature only when the socket asked
// sigs=1; the adapter must pass whatever arrives through to the sampler.
func TestPumpdataSignaturePassthrough(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		conn.WriteJSON(map[string]any{"type": "hello", "commitment": "processed"})
		conn.WriteJSON(pumpdataMsg{Type: "create", Mint: "mintA", Slot: 1, Idx: 1, Signature: "SIG123"})
		conn.WriteJSON(map[string]any{"type": "session_end", "reconnect": true})
	})
	feed := &pumpdataStream{commitment: "processed"}
	var gotMint, gotSig string
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, sig string) {
		gotMint, gotSig = mint, sig
	})
	if gotMint != "mintA" || gotSig != "SIG123" {
		t.Errorf("launch = (%q, %q), want (mintA, SIG123)", gotMint, gotSig)
	}
}

// PumpPortal create events carry the signature by default; the adapter
// passes it through for the sampler.
func TestPumpportalSignaturePassthrough(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close() // the socket closing ends the protocol loop
		var sub map[string]string
		if err := conn.ReadJSON(&sub); err != nil {
			return
		}
		conn.WriteJSON(map[string]any{"txType": "create", "pool": "pump", "mint": "mintA", "signature": "SIG456"})
	})
	feed := &pumpportalFeed{}
	var gotMint, gotSig string
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, sig string) {
		gotMint, gotSig = mint, sig
	})
	if gotMint != "mintA" || gotSig != "SIG456" {
		t.Errorf("launch = (%q, %q), want (mintA, SIG456)", gotMint, gotSig)
	}
}
