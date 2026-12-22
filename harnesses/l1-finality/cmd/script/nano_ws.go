package main

import (
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	"github.com/gorilla/websocket"
)

// Nano (XNO) finality, timed on one node from the block's arrival to its
// confirmation.
//
// Nano has no chain-wide blocks: every account has its own chain, and each
// block is confirmed on its own by Open Representative Voting, a block being
// final once representatives holding a quorum of the online voting weight
// (67 %) have voted for it. A node's WebSocket server publishes both ends of
// that process:
//
//   - `new_unconfirmed_block`: the node has just processed a block received
//     live from the network, not yet confirmed (T1);
//   - `confirmation` with `confirmation_type: active_quorum`: an election for
//     that block reached quorum (T2). Blocks confirmed only because a later
//     block on the same chain was confirmed ("inactive") are not timed.
//
// Every message carries the node's own `time` in milliseconds, so both ends
// are read from the same clock and WebSocket delivery delay cancels out. When
// a message has no `time`, our arrival clock stands in for that end.
//
// An unconfirmed block message carries the block but not its hash, so a block
// is matched to its confirmation on (account, previous), which identifies one
// block on an account chain; the confirmation also carries the block. Blocks
// seen confirmed without an earlier unconfirmed sighting (published before we
// connected, or confirmed through another route) are not timed, and readings
// outside 0 to 60 s are dropped.

// blocklattice.io runs a public node whose WebSocket publishes both topics
// (checked 2026-12-22; nanoslo.0x.no forwards confirmations only).
const nanoDefaultWS = "wss://www.blocklattice.io/ws"

type nanoBlockKey struct{ account, previous string }

type nanoState struct {
	seen map[nanoBlockKey]time.Time
}

func newNanoState() *nanoState { return &nanoState{seen: map[nanoBlockKey]time.Time{}} }

// nanoMessage is the envelope of both topics.
type nanoMessage struct {
	Topic   string          `json:"topic"`
	Time    string          `json:"time"`
	Message json.RawMessage `json:"message"`
}

type nanoBlock struct {
	Account  string `json:"account"`
	Previous string `json:"previous"`
}

type nanoConfirmation struct {
	Account          string     `json:"account"`
	Hash             string     `json:"hash"`
	ConfirmationType string     `json:"confirmation_type"`
	Block            *nanoBlock `json:"block"`
}

// nanoTime returns the node's timestamp of the message, or arrival.
func nanoTime(s string, arrival time.Time) time.Time {
	if ms, err := strconv.ParseInt(s, 10, 64); err == nil && ms > 0 {
		return time.UnixMilli(ms)
	}
	return arrival
}

// observe handles one WebSocket message and returns the finality lag when it
// completes a pair.
func (st *nanoState) observe(raw []byte, arrival time.Time) (time.Duration, bool) {
	var m nanoMessage
	if err := json.Unmarshal(raw, &m); err != nil || len(m.Message) == 0 {
		return 0, false
	}
	at := nanoTime(m.Time, arrival)
	switch m.Topic {
	case "new_unconfirmed_block":
		var b nanoBlock
		if json.Unmarshal(m.Message, &b) != nil || b.Account == "" || b.Previous == "" {
			return 0, false
		}
		k := nanoBlockKey{b.Account, b.Previous}
		if _, ok := st.seen[k]; !ok {
			st.seen[k] = at
		}
		st.prune(at)
		return 0, false
	case "confirmation":
		var c nanoConfirmation
		if json.Unmarshal(m.Message, &c) != nil || c.Block == nil {
			return 0, false
		}
		if c.ConfirmationType != "" && c.ConfirmationType != "active_quorum" {
			return 0, false
		}
		k := nanoBlockKey{c.Block.Account, c.Block.Previous}
		t1, ok := st.seen[k]
		if !ok {
			return 0, false
		}
		delete(st.seen, k)
		lag := at.Sub(t1)
		if lag < 0 || lag > 60*time.Second {
			return 0, false
		}
		return lag, true
	}
	return 0, false
}

// prune forgets blocks that never confirmed within two minutes, so a node
// that publishes unconfirmed spam cannot grow the map without bound.
func (st *nanoState) prune(now time.Time) {
	if len(st.seen) < 10000 {
		return
	}
	for k, t := range st.seen {
		if now.Sub(t) > 2*time.Minute {
			delete(st.seen, k)
		}
	}
}

func StartNanoWallClock() {
	url := getenvDefault("WS_NANO", nanoDefaultWS)
	go func() {
		backoff := 2 * time.Second
		for {
			err := runNanoWS(url)
			if err != nil {
				fmt.Printf("[L1][nano] WS error: %v (reconnecting in %v)\n", err, backoff)
				wallClockHealth.WithLabelValues("nano").Set(0)
			}
			time.Sleep(backoff)
			if backoff < 60*time.Second {
				backoff *= 2
			}
		}
	}()
}

func runNanoWS(url string) error {
	conn, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.Close()

	subs := []string{
		`{"action":"subscribe","topic":"new_unconfirmed_block"}`,
		`{"action":"subscribe","topic":"confirmation","options":{"confirmation_type":"active_quorum","include_election_info":false}}`,
	}
	for _, s := range subs {
		if err := conn.WriteMessage(websocket.TextMessage, []byte(s)); err != nil {
			return fmt.Errorf("subscribe: %w", err)
		}
	}
	wallClockHealth.WithLabelValues("nano").Set(1)
	fmt.Println("[L1][nano] WS connected, subscribed to new_unconfirmed_block + confirmation")

	st := newNanoState()
	n := 0
	// The network carries a few blocks a second; a minute with no message
	// at all means the node stopped publishing, so reconnect.
	conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			return fmt.Errorf("read: %w", err)
		}
		now := time.Now()
		conn.SetReadDeadline(now.Add(60 * time.Second))
		lag, ok := st.observe(msg, now)
		if !ok {
			continue
		}
		ms := float64(lag.Milliseconds())
		recordWallClock("nano", ms)
		if n++; n%50 == 0 {
			fmt.Printf("[L1][nano] confirmed %d blocks, last lag=%.0fms\n", n, ms)
		}
	}
}
