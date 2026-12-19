package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

// testWSServer upgrades connections and hands the conn to handle. It binds
// loopback only: no external network, no providers.
func testWSServer(t *testing.T, handle func(conn *websocket.Conn)) *httptest.Server {
	t.Helper()
	up := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := up.Upgrade(w, r, nil)
		if err != nil {
			t.Errorf("upgrade: %v", err)
			return
		}
		handle(conn)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func wsURL(t *testing.T, srv *httptest.Server) string {
	t.Helper()
	return "ws://" + strings.TrimPrefix(srv.URL, "http://")
}

// pumpdata protocol: hello + create + duplicate create + control frames +
// session_end. The adapter must emit exactly one launch, drop the duplicate
// on (slot, idx, type, mint), ignore control frames, and end cleanly on
// session_end.
func TestPumpdataProtocol(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close() // a hijacked conn is not closed by the handler returning
		conn.WriteJSON(map[string]any{"type": "hello"})
		conn.WriteJSON(pumpdataMsg{Type: "create", Mint: "mintA", Slot: 100, Idx: 1})
		conn.WriteJSON(pumpdataMsg{Type: "create", Mint: "mintA", Slot: 100, Idx: 1}) // duplicate
		conn.WriteJSON(pumpdataMsg{Type: "create", Mint: "mintB", Slot: 100, Idx: 2}) // same slot+idx, different mint: not a duplicate
		conn.WriteJSON(map[string]any{"type": "revert", "mint": "mintC"})
		conn.WriteJSON(map[string]any{"type": "ping"})
		conn.WriteJSON(map[string]any{"type": "session_end"})
	})

	feed := &pumpdataStream{commitment: "confirmed"}

	var got []string
	var gotReplay []bool
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, at time.Time, replayed bool, _ string) {
		got = append(got, mint)
		gotReplay = append(gotReplay, replayed)
	})
	var se *errSessionEnd
	if !errors.As(err, &se) {
		t.Fatalf("protocol returned %v, want errSessionEnd on session_end", err)
	}
	if se.wait != 30*time.Second {
		t.Errorf("keyless confirmed session-end wait = %s, want 30s", se.wait)
	}
	if len(got) != 2 || got[0] != "mintA" || got[1] != "mintB" {
		t.Errorf("launches = %v, want [mintA mintB] (duplicate dropped)", got)
	}
	for _, r := range gotReplay {
		if r {
			t.Error("live events must not be marked replayed")
		}
	}
}

// The session-end wait follows the provider policy: keyless shred waits an
// hour, everything else a short pause that also stops hot-looping when the
// server ends a session immediately.
func TestSessionEndWait(t *testing.T) {
	cases := []struct {
		feed *pumpdataStream
		want time.Duration
	}{
		{&pumpdataStream{commitment: "shred"}, time.Hour},
		{&pumpdataStream{commitment: "shred", key: "k"}, 30 * time.Second},
		{&pumpdataStream{commitment: "confirmed"}, 30 * time.Second},
		{&pumpdataStream{commitment: "confirmed", key: "k"}, 30 * time.Second},
	}
	for _, c := range cases {
		if got := c.feed.sessionEndWait(); got != c.want {
			t.Errorf("%s wait = %s, want %s", c.feed.commitment, got, c.want)
		}
	}
}

// A replayed event after a reconnect is emitted with replayed=true and the
// dedupe set prevents double emission of the same live event.
func TestPumpdataDedupeAcrossReconnect(t *testing.T) {
	sess := &pumpdataSession{seen: map[string]bool{}}
	m := pumpdataMsg{Type: "create", Mint: "mintA", Slot: 100, Idx: 1}
	if sess.duplicate(m) {
		t.Fatal("first sight must not be a duplicate")
	}
	if !sess.duplicate(m) {
		t.Fatal("second sight must be a duplicate")
	}
	m.Idx = 2
	if sess.duplicate(m) {
		t.Fatal("different idx is a different event")
	}
	m2 := pumpdataMsg{Type: "create", Mint: "mintB", Slot: 100, Idx: 1}
	if sess.duplicate(m2) {
		t.Fatal("different mint is a different event")
	}
}

// pumpportal protocol: the subscribe message goes out first, and only
// txType=create + pool=pump events become launches. The handler returns
// after the last event, which closes the socket and ends the protocol
// loop; no sleeps, no sequencing races.
func TestPumpportalProtocol(t *testing.T) {
	submitted := make(chan string, 1)
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close() // a hijacked conn is not closed by the handler returning
		var sub map[string]string
		if err := conn.ReadJSON(&sub); err != nil {
			return
		}
		submitted <- sub["method"]
		conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: "mintA"})
		conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "raydium", Mint: "mintB"}) // other pool: filtered
		conn.WriteJSON(pumpportalMsg{TxType: "migrate", Pool: "pump", Mint: "mintC"})   // other txType: filtered
		conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: ""})         // no mint: filtered
		conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: "mintD"})    // counted
		// conn.Close above ends the protocol loop; no sleeps, no races.
	})

	feed := &pumpportalFeed{}
	var got []string
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Any error is fine here: the socket closing is the expected end.
	_ = feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, at time.Time, replayed bool, _ string) {
		got = append(got, mint)
	})
	select {
	case method := <-submitted:
		if method != "subscribeNewToken" {
			t.Errorf("subscribe method = %q, want subscribeNewToken", method)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("subscribe message never sent")
	}
	if len(got) != 2 || got[0] != "mintA" || got[1] != "mintD" {
		t.Errorf("launches = %v, want [mintA mintD]", got)
	}
}

// The pool filter against a recorded event list: the exact shapes PumpPortal
// pushes, counted without any socket.
func TestPumpportalFilterFixture(t *testing.T) {
	events := []byte(`[
		{"signature":"a","txType":"create","pool":"pump","mint":"m1"},
		{"signature":"b","txType":"create","pool":"raydium","mint":"m2"},
		{"signature":"c","txType":"create","pool":"moonshot","mint":"m3"},
		{"signature":"d","txType":"migrate","pool":"pump","mint":"m4"},
		{"signature":"e","txType":"create","pool":"pump","mint":"m5"},
		{"signature":"f","txType":"increaseLiquidity","pool":"pump","mint":"m6"}
	]`)
	var msgs []pumpportalMsg
	if err := json.Unmarshal(events, &msgs); err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, m := range msgs {
		if isPumpLaunch(m) {
			n++
		}
	}
	if n != 2 {
		t.Errorf("pump launches = %d, want 2 (m1, m5)", n)
	}
}

func dialTest(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatalf("dial %s: %v", url, err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

// A healthy feed with steady traffic must not flap: no disconnect window,
// health stays up, no reconnects. Regression test for the runner-level
// silence watchdog that fired on a fixed timer regardless of traffic and
// killed every healthy connection on schedule.
func TestRunFeedHealthyTrafficNoFlap(t *testing.T) {
	// Synthetic key: the reconnect counter is a package global, so a
	// test-unique label keeps the assertion order-independent.
	k := feedKey{provider: "test-noflap", commitment: "processed"}
	stayOpen := make(chan struct{})
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close() // a hijacked conn is not closed by the handler returning
		var sub map[string]string
		_ = conn.ReadJSON(&sub) // subscribeNewToken
		for i := 0; i < 5; i++ {
			if err := conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: fmt.Sprintf("mint%d", i)}); err != nil {
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		<-stayOpen // hold the connection open until cleanup
	})
	// Registered after srv.Close so LIFO cleanup unblocks the handler
	// before the server waits for it, even on a t.Fatalf failure path.
	t.Cleanup(sync.OnceFunc(func() { close(stayOpen) }))

	book := NewRaceBook([]feedKey{k}, time.Now)
	healthUp := 0
	before := testutil.ToFloat64(feedReconnects.WithLabelValues(k.String()))
	r := feedRunner{
		spec:    feedSpec{key: k, dial: defaultDialer(wsURL(t, srv)), protocol: (&pumpportalFeed{}).protocol},
		book:    book,
		health:  func(feedKey, bool) { healthUp++ },
		discSec: func(feedKey, float64) { t.Error("disconnect published on a healthy feed") },
	}
	ctx, cancel := context.WithCancel(context.Background())
	out := make(chan arrival, 16)
	done := make(chan struct{})
	go func() { defer close(done); runFeed(ctx, r, out) }()

	got := 0
	for got < 5 {
		select {
		case <-out:
			got++
		case <-time.After(3 * time.Second):
			t.Fatalf("only %d arrivals in 3s", got)
		}
	}
	cancel()
	<-done

	if len(book.down[k]) != 0 {
		t.Errorf("healthy feed recorded %d disconnect windows", len(book.down[k]))
	}
	if healthUp == 0 {
		t.Error("feed never reported healthy")
	}
	// Delta, not absolute: the counter is a package global and may carry
	// values from earlier runs (-count, ordering).
	if d := testutil.ToFloat64(feedReconnects.WithLabelValues(k.String())) - before; d != 0 {
		t.Errorf("feed_reconnects delta = %v, want 0 on a healthy feed", d)
	}
}

// A feed that dies and reconnects must open a disconnect window when the
// connection ends, close it at the next successful dial, count the
// reconnect, and publish the downtime. Clean reconnects (provider session
// ends) take the same path, so they count too.
func TestRunFeedReconnectClosesWindow(t *testing.T) {
	k := feedKey{provider: "test-reconnect", commitment: "processed"}
	stayOpen := make(chan struct{})
	var mu sync.Mutex
	conns := 0
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		var sub map[string]string
		_ = conn.ReadJSON(&sub)
		if err := conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: "mintA"}); err != nil {
			return
		}
		mu.Lock()
		conns++
		n := conns
		mu.Unlock()
		if n == 1 {
			return // socket closes: the feed dies
		}
		_ = conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: "mintB"})
		<-stayOpen // second connection stays up until cleanup
	})
	// Registered after srv.Close so LIFO cleanup unblocks the handler
	// before the server waits for it, even on a t.Fatalf failure path.
	t.Cleanup(sync.OnceFunc(func() { close(stayOpen) }))

	book := NewRaceBook([]feedKey{k}, time.Now)
	var sawDown, sawUp bool
	discCalls := 0
	before := testutil.ToFloat64(feedReconnects.WithLabelValues(k.String()))
	r := feedRunner{
		spec: feedSpec{key: k, dial: defaultDialer(wsURL(t, srv)), protocol: (&pumpportalFeed{}).protocol},
		book: book,
		health: func(_ feedKey, up bool) {
			if up {
				sawUp = true
			} else {
				sawDown = true
			}
		},
		discSec: func(feedKey, float64) { discCalls++ },
	}
	ctx, cancel := context.WithCancel(context.Background())
	out := make(chan arrival, 16)
	done := make(chan struct{})
	go func() { defer close(done); runFeed(ctx, r, out) }()

	got := map[string]bool{}
	for len(got) < 2 {
		select {
		case a := <-out:
			got[a.mint] = true
		case <-time.After(8 * time.Second):
			t.Fatalf("only arrivals %v in 8s (no reconnect?)", got)
		}
	}
	cancel()
	<-done

	if !got["mintA"] || !got["mintB"] {
		t.Errorf("arrivals = %v, want mintA and mintB", got)
	}
	if !sawDown || !sawUp {
		t.Errorf("health saw down=%v up=%v, want both", sawDown, sawUp)
	}
	// Delta, not absolute: the counter is a package global and may carry
	// values from earlier runs (-count, ordering).
	if d := testutil.ToFloat64(feedReconnects.WithLabelValues(k.String())) - before; d != 1 {
		t.Errorf("feed_reconnects delta = %v, want 1", d)
	}
	if discCalls != 1 {
		t.Errorf("disconnected_seconds published %d times, want 1", discCalls)
	}
	ivs := book.down[k]
	if len(ivs) != 1 || ivs[0].to.IsZero() {
		t.Errorf("disconnect windows = %v, want exactly one closed window", ivs)
	}
}
