package main

import (
	"context"
	"errors"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

// since_slot resumes a confirmed session's replay; the server refuses it on
// shred and processed sockets (since_slot_needs_confirmed), so only the
// confirmed row may carry it.
func TestPumpdataSinceSlotGate(t *testing.T) {
	cases := []struct {
		name string
		p    *pumpdataStream
		want bool // since_slot present
	}{
		{"confirmed keyed", &pumpdataStream{commitment: "confirmed", key: "k", sess: &pumpdataSession{lastSlot: 5}}, true},
		{"confirmed keyless", &pumpdataStream{commitment: "confirmed", sess: &pumpdataSession{lastSlot: 5}}, false},
		{"confirmed no progress", &pumpdataStream{commitment: "confirmed", key: "k"}, false},
		{"shred keyed", &pumpdataStream{commitment: "shred", key: "k", sess: &pumpdataSession{lastSlot: 5}}, false},
		{"processed keyed", &pumpdataStream{commitment: "processed", key: "k", sess: &pumpdataSession{lastSlot: 5}}, false},
	}
	for _, c := range cases {
		u, err := url.Parse(c.p.url())
		if err != nil {
			t.Fatalf("%s: url %q: %v", c.name, c.p.url(), err)
		}
		if has := u.Query().Has("since_slot"); has != c.want {
			t.Errorf("%s: since_slot present = %v, want %v", c.name, has, c.want)
		}
	}
}

// replay_end carries "replayed": <count>, a number: the adapter must absorb
// it without dropping the socket (a bool field would fail the whole frame),
// and create events carry "replayed": true, which flags the report. An
// undecodable frame must not drop the socket either: it is counted and
// skipped.
func TestPumpdataReplayEndFrame(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close() // a hijacked conn is not closed by the handler returning
		conn.WriteJSON(map[string]any{"type": "hello"})
		conn.WriteJSON(pumpdataMsg{Type: "create", Mint: "mintA", Slot: 100, Idx: 1})
		conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"replay_end","complete":true,"replayed":42,"last_slot":100}`))
		conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"create","slot":"not-a-number"}`)) // undecodable
		conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"create","mint":"mintB","slot":101,"idx":1,"replayed":true}`))
		conn.WriteJSON(map[string]any{"type": "session_end"})
	})

	feed := &pumpdataStream{commitment: "confirmed"}
	before := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpdata", "confirmed"))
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
	if len(got) != 2 || got[0] != "mintA" || got[1] != "mintB" {
		t.Errorf("launches = %v, want [mintA mintB] (socket survived replay_end and the bad frame)", got)
	}
	if len(gotReplay) != 2 || gotReplay[0] || !gotReplay[1] {
		t.Errorf("replayed flags = %v, want [false true]", gotReplay)
	}
	if d := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpdata", "confirmed")) - before; d != 1 {
		t.Errorf("decode_errors delta = %v, want 1", d)
	}
}

// Hello is where a row learns what it actually got: the server silently
// serves confirmed data when a shred request is not exposed. A hello that
// does not echo the row's commitment means the row would publish another
// commitment's numbers: refuse to score, plain error so the runner backs
// off and marks health 0.
func TestPumpdataHelloCommitmentCheck(t *testing.T) {
	cases := []struct {
		name       string
		commitment string
		hello      string // raw JSON frame
		want       []string
	}{
		{"shred served silent confirmed", "shred", `{"type":"hello"}`, nil},
		{"shred served as confirmed", "shred", `{"type":"hello","commitment":"confirmed"}`, nil},
		{"shred echo", "shred", `{"type":"hello","commitment":"shred","shred_live":true}`, []string{"mintA"}},
		{"processed silent", "processed", `{"type":"hello"}`, nil},
		{"processed echo", "processed", `{"type":"hello","commitment":"processed"}`, []string{"mintA"}},
		{"confirmed served as shred", "confirmed", `{"type":"hello","commitment":"shred"}`, nil},
		{"confirmed echo", "confirmed", `{"type":"hello","commitment":"confirmed"}`, []string{"mintA"}},
		{"confirmed silent", "confirmed", `{"type":"hello"}`, []string{"mintA"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := testWSServer(t, func(conn *websocket.Conn) {
				defer conn.Close()
				conn.WriteMessage(websocket.TextMessage, []byte(c.hello))
				conn.WriteJSON(pumpdataMsg{Type: "create", Mint: "mintA", Slot: 1, Idx: 1})
				conn.WriteJSON(map[string]any{"type": "session_end"})
			})
			feed := &pumpdataStream{commitment: c.commitment, key: "k"}
			var got []string
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			err := feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, _ string) {
				got = append(got, mint)
			})
			if len(got) != len(c.want) {
				t.Fatalf("launches = %v, want %v", got, c.want)
			}
			for i := range c.want {
				if got[i] != c.want[i] {
					t.Fatalf("launches = %v, want %v", got, c.want)
				}
			}
			if len(c.want) == 0 {
				var se *errSessionEnd
				if errors.As(err, &se) {
					t.Errorf("mismatch ended as a session end (%v), want a plain error", err)
				}
				if err == nil {
					t.Error("mismatch must end the connection with an error")
				}
			}
		})
	}
}

// Upstream liveness: the provider announces whether the shred feed is live
// in hello (shred_live) and in feed frames. The seconds it was not live are
// counted; repeated frames in the same state must not move the interval. A
// fake clock advancing one second per observation makes the arithmetic
// exact: three repeated down frames must add nothing, and an open down
// interval must flush when the connection ends.
func TestShredDownSeconds(t *testing.T) {
	newFeed := func() (*pumpdataStream, *int) {
		tick := 0
		feed := &pumpdataStream{
			commitment: "shred",
			key:        "k",
			now: func() time.Time {
				tick++
				return time.Unix(int64(tick), 0)
			},
		}
		return feed, &tick
	}
	run := func(t *testing.T, feed *pumpdataStream, frames []string) {
		t.Helper()
		srv := testWSServer(t, func(conn *websocket.Conn) {
			defer conn.Close()
			for _, f := range frames {
				if err := conn.WriteMessage(websocket.TextMessage, []byte(f)); err != nil {
					return
				}
			}
		})
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(string, time.Time, bool, string) {})
	}
	label := []string{"pumpdata", "shred"}

	t.Run("repeated frames do not move the interval", func(t *testing.T) {
		feed, _ := newFeed()
		before := testutil.ToFloat64(shredDownSeconds.WithLabelValues(label...))
		run(t, feed, []string{
			`{"type":"hello","commitment":"shred","shred_live":false}`,
			`{"type":"feed","commitment":"shred","live":false}`,
			`{"type":"feed","commitment":"shred","live":false}`,
			`{"type":"feed","commitment":"shred","live":false}`,
			`{"type":"feed","commitment":"shred","live":true}`,
			`{"type":"session_end","reconnect":true}`,
		})
		// hello down at t=1s, live frame at t=2s: exactly one second down.
		// If the repeated frames moved liveSince, this would be 4s.
		if d := testutil.ToFloat64(shredDownSeconds.WithLabelValues(label...)) - before; d != 1 {
			t.Errorf("shred_down delta = %v, want 1s", d)
		}
	})

	t.Run("open down interval flushes at connection end", func(t *testing.T) {
		feed, _ := newFeed()
		before := testutil.ToFloat64(shredDownSeconds.WithLabelValues(label...))
		run(t, feed, []string{
			`{"type":"hello","commitment":"shred","shred_live":false}`,
			`{"type":"session_end"}`,
		})
		// hello down at t=1s, flushed at t=2s when the connection ends.
		if d := testutil.ToFloat64(shredDownSeconds.WithLabelValues(label...)) - before; d != 1 {
			t.Errorf("shred_down delta = %v, want 1s", d)
		}
	})

	t.Run("other rows do not track liveness", func(t *testing.T) {
		feed, _ := newFeed()
		feed.commitment = "processed"
		before := testutil.ToFloat64(shredDownSeconds.WithLabelValues(label...))
		run(t, feed, []string{
			`{"type":"hello","commitment":"processed"}`,
			`{"type":"feed","commitment":"processed","live":false}`,
			`{"type":"session_end"}`,
		})
		if d := testutil.ToFloat64(shredDownSeconds.WithLabelValues(label...)) - before; d != 0 {
			t.Errorf("shred_down delta = %v, want 0 on the processed row", d)
		}
	})
}

// The session_end frame carries the provider's own reconnect policy:
// cooldown_sec when present, reconnect:true means at once, anything else
// falls back to the local policy.
func TestSessionEndWaitFor(t *testing.T) {
	p := &pumpdataStream{commitment: "confirmed"}
	cases := []struct {
		m    pumpdataMsg
		want time.Duration
	}{
		{pumpdataMsg{Reconnect: true}, 0},
		{pumpdataMsg{CooldownSec: 120}, 120 * time.Second},
		{pumpdataMsg{Reconnect: true, CooldownSec: 120}, 120 * time.Second}, // cooldown wins
		{pumpdataMsg{CooldownSec: 1e10}, 30 * time.Second},                  // past the sanity bound: corrupt frame, fall back
		{pumpdataMsg{}, 30 * time.Second},                                   // no policy: fallback
	}
	for _, c := range cases {
		if got := p.sessionEndWaitFor(c.m); got != c.want {
			t.Errorf("sessionEndWaitFor(%+v) = %s, want %s", c.m, got, c.want)
		}
	}
}

// Row selection: one row per commitment class on its own key, in the fixed
// order; duplicate key values and the keyless one-socket-per-IP limit drop
// later rows instead of evicting in a loop.
func TestSelectPumpdataRows(t *testing.T) {
	cases := []struct {
		name         string
		keyConfirmed string
		keyProcessed string
		keyShred     string
		wantRows     []string
	}{
		{
			name: "all keyed", keyConfirmed: "kc", keyProcessed: "kp", keyShred: "ks",
			wantRows: []string{"confirmed", "processed", "shred"},
		},
		{
			name: "duplicate key drops the later row", keyConfirmed: "kc", keyProcessed: "kc", keyShred: "ks",
			wantRows: []string{"confirmed", "shred"},
		},
		{
			name: "shred needs a key", keyConfirmed: "kc", keyProcessed: "kp",
			wantRows: []string{"confirmed", "processed"},
		},
		{
			name:     "keyless deploy runs one row",
			wantRows: []string{"confirmed"},
		},
		{
			name: "keyless slot is shared by nothing else", keyConfirmed: "kc", keyShred: "ks",
			wantRows: []string{"confirmed", "processed", "shred"}, // processed runs keyless alone
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rows, dropped := selectPumpdataRows(c.keyConfirmed, c.keyProcessed, c.keyShred)
			if len(rows) != len(c.wantRows) {
				t.Fatalf("rows = %v (dropped %v), want %v", rows, dropped, c.wantRows)
			}
			for i, r := range rows {
				if r.commitment != c.wantRows[i] {
					t.Errorf("rows = %v, want %v", rows, c.wantRows)
				}
			}
			if len(c.wantRows) < 3 && len(dropped) == 0 {
				t.Errorf("rows dropped but nothing reported: %v", dropped)
			}
		})
	}
}

// A server that ends every session at once with "reconnect at once" is
// refusing us, not ending a session: after a few in a row the runner must
// fall back to the backoff instead of a dial storm.
func TestRunFeedShortSessionStorm(t *testing.T) {
	k := feedKey{provider: "test-storm", commitment: "shred"}
	var mu sync.Mutex
	dials := 0
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		mu.Lock()
		dials++
		mu.Unlock()
		_ = conn.WriteJSON(map[string]any{"type": "session_end", "reconnect": true})
	})
	book := NewRaceBook([]feedKey{k}, time.Now)
	r := feedRunner{
		spec:    feedSpec{key: k, dial: defaultDialer(wsURL(t, srv)), protocol: (&pumpdataStream{commitment: "shred"}).protocol},
		book:    book,
		health:  func(feedKey, bool) {},
		discSec: func(feedKey, float64) {},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out := make(chan arrival, 16)
	done := make(chan struct{})
	go func() { defer close(done); runFeed(ctx, r, out) }()
	<-done

	mu.Lock()
	n := dials
	mu.Unlock()
	// Without the guard the zero-wait reconnect loops in milliseconds and
	// would have dialed dozens of times in 2s; with it the backoff takes
	// over after three short sessions.
	if n > 10 {
		t.Errorf("dialed %d times in 2s: zero-wait session ends are hot-looping", n)
	}
	if n < 3 {
		t.Errorf("dialed only %d times in 2s, want at least the first three short sessions", n)
	}
}

// PumpPortal: one undecodable frame must not drop a healthy socket, and
// every arrival is stamped the moment the bytes land.
func TestPumpportalDecodeErrorContinues(t *testing.T) {
	srv := testWSServer(t, func(conn *websocket.Conn) {
		defer conn.Close()
		var sub map[string]string
		_ = conn.ReadJSON(&sub) // subscribeNewToken
		// txType must be a string: undecodable.
		conn.WriteMessage(websocket.TextMessage, []byte(`{"txType":123,"pool":"pump","mint":"mintX"}`))
		conn.WriteJSON(pumpportalMsg{TxType: "create", Pool: "pump", Mint: "mintA"})
	})
	before := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpportal", "processed"))
	feed := &pumpportalFeed{}
	var got []string
	var at time.Time
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = feed.protocol(ctx, dialTest(t, wsURL(t, srv)), func(mint string, stamp time.Time, _ bool, _ string) {
		got = append(got, mint)
		at = stamp
	})
	if len(got) != 1 || got[0] != "mintA" {
		t.Errorf("launches = %v, want [mintA] (socket survived the bad frame)", got)
	}
	if d := testutil.ToFloat64(decodeErrors.WithLabelValues("pumpportal", "processed")) - before; d != 1 {
		t.Errorf("decode_errors delta = %v, want 1", d)
	}
	if at.IsZero() || at.Before(start) || at.After(time.Now()) {
		t.Errorf("arrival stamp %v not within the harness window [%v, now]", at, start)
	}
}

// The PumpPortal row stays keyless by default; PUMPPORTAL_KEY, when set,
// rides the dial URL as ?api-key=.
func TestPumpportalDialURL(t *testing.T) {
	if got := pumpportalURL(""); got != "wss://pumpportal.fun/api/data" {
		t.Errorf("keyless URL = %s", got)
	}
	if got := pumpportalURL("k123"); got != "wss://pumpportal.fun/api/data?api-key=k123" {
		t.Errorf("keyed URL = %s", got)
	}
}
