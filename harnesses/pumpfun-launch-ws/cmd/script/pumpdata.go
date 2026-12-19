package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"time"

	"github.com/gorilla/websocket"
)

// pumpdataStream is the pumpdata.fun launch stream adapter.
//
// Protocol (pumpdata.fun/pump-fun-stream.md):
//   - wss://pumpdata.fun/stream?types=create&commitment=<shred|confirmed|
//     processed>[&key=][&since_slot=]
//   - the first frame is a JSON hello; on shred and processed sockets it
//     echoes the commitment class and the upstream feed's liveness
//     (shred_live / processed_live). A confirmed hello carries no
//     commitment field.
//   - then create events {type, mint, deployer, name, symbol, slot, idx,
//     ts, replayed?, seen_ms?, signature?}. The signature rides along only
//     when the socket asks sigs=1, and the harness never asks: the server
//     holds sigs=1 clients up to 500ms waiting for the signature, which
//     would corrupt the arrival latency the row exists to measure.
//   - a JSON heartbeat ping every 15s; no frame within 30s means reconnect
//   - dedupe on (slot, idx, type, mint); replayed events are marked
//   - feed frames {type:feed, commitment, live} announce upstream outages
//     and recoveries on the shred socket
//   - keyed sessions resume with since_slot (confirmed sockets only: the
//     server refuses it on shred and processed with since_slot_needs_confirmed)
//   - keyless sessions end after 15 minutes; session_end carries the
//     provider's reconnect policy (reconnect:true, or cooldown_sec) and the
//     socket closes 4002
//
// seen_ms is a provider timestamp and is never used: every arrival is
// stamped on the harness clock by the adapter, the moment the bytes land.
type pumpdataStream struct {
	commitment string
	key        string
	sess       *pumpdataSession // survives reconnects so resume and dedupe work
	now        func() time.Time // upstream-liveness clock; nil means time.Now
}

func (p *pumpdataStream) ensureSession() *pumpdataSession {
	if p.sess == nil {
		p.sess = &pumpdataSession{seen: map[string]bool{}}
	}
	return p.sess
}

func (p *pumpdataStream) url() string {
	u := url.URL{Scheme: "wss", Host: "pumpdata.fun", Path: "/stream"}
	q := u.Query()
	q.Set("types", "create")
	q.Set("commitment", p.commitment)
	if p.key != "" {
		q.Set("key", p.key)
	}
	// since_slot resumes a confirmed session's replay. The server refuses
	// it on shred and processed sockets (since_slot_needs_confirmed), so
	// only the confirmed row may carry it.
	if sess := p.sess; sess != nil && p.commitment == "confirmed" && sess.lastSlot > 0 && p.key != "" {
		q.Set("since_slot", fmt.Sprintf("%d", sess.lastSlot))
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// pumpdataMsg is the envelope of every pumpdata stream frame.
//
// Replayed is RawMessage because create events carry "replayed": true while
// replay_end carries "replayed": <count>; a bool field would fail to decode
// the whole replay_end frame and drop a healthy socket.
type pumpdataMsg struct {
	Type        string          `json:"type"`
	Mint        string          `json:"mint"`
	Slot        uint64          `json:"slot"`
	Idx         uint64          `json:"idx"`
	Replayed    json.RawMessage `json:"replayed"`
	Commitment  string          `json:"commitment"`   // hello (shred/processed) and feed frames
	ShredLive   bool            `json:"shred_live"`   // shred hello: the upstream feed's state
	Live        bool            `json:"live"`         // feed frames
	Reconnect   bool            `json:"reconnect"`    // session_end: reconnect at once
	CooldownSec float64         `json:"cooldown_sec"` // session_end: the provider's wait
	Signature   string          `json:"signature"`    // create events, only when the socket asked sigs=1
}

// isReplayed reports a create event's "replayed": true. replay_end's
// numeric "replayed" never matches.
func (m pumpdataMsg) isReplayed() bool {
	return string(m.Replayed) == "true"
}

// pumpdataSession is one feed's stream state: the dedupe set and the last
// slot seen, used to resume a keyed session after a reconnect.
type pumpdataSession struct {
	seen     map[string]bool // key: slot:idx:type:mint
	lastSlot uint64
}

func (s *pumpdataSession) duplicate(m pumpdataMsg) bool {
	key := fmt.Sprintf("%d:%d:%s:%s", m.Slot, m.Idx, m.Type, m.Mint)
	if s.seen[key] {
		return true
	}
	if len(s.seen) > 500_000 {
		// A day of pump launches is far below this; the set only grows on
		// reconnect-heavy days. shortcut: clear wholesale, replay covers
		// the gap; upgrade to a ring buffer if it ever matters.
		s.seen = map[string]bool{}
	}
	s.seen[key] = true
	return false
}

// sessionEndWait is the fallback reconnect policy when a session_end frame
// carries no policy of its own (or the frame was missed and the socket
// closed 4002). The frame's own reconnect/cooldown values win; see
// sessionEndWaitFor.
func (p *pumpdataStream) sessionEndWait() time.Duration {
	if p.key == "" && p.commitment == "shred" {
		return time.Hour
	}
	return 30 * time.Second
}

// sessionEndWaitFor turns a session_end frame into a reconnect wait: the
// frame's cooldown_sec wins when present; reconnect:true with no cooldown
// means reconnect at once; anything else falls back to the local policy.
func (p *pumpdataStream) sessionEndWaitFor(m pumpdataMsg) time.Duration {
	if m.CooldownSec > 0 {
		// Sanity bound at the trust boundary, not a policy cap: the server
		// parses cooldown_sec from a header as an unbounded u64, and a
		// corrupt value overflows Duration or parks the row for centuries.
		// Anything a session platform would actually ask for is far below.
		if d := time.Duration(m.CooldownSec * float64(time.Second)); d > 0 && d <= 24*time.Hour {
			return d
		}
	}
	if m.Reconnect {
		return 0
	}
	return p.sessionEndWait()
}

// pumpdataRow is one pumpdata feed row: a commitment class and its key.
type pumpdataRow struct {
	commitment string
	key        string
}

// selectPumpdataRows picks the pumpdata rows to run, in the fixed order
// confirmed, processed, shred, each on its own key. A free key holds one
// socket and the server replaces the oldest connection with the newest, so
// two rows sharing a key value would evict each other in a loop: the later
// row is dropped. Shred needs a key outright: keyless shred sessions are
// 15-minute previews that cool down for an hour before the server lets the
// caller reconnect, far too gappy to race. A row without a key runs keyless
// in 15-minute sessions, but the free tier allows one socket per caller IP,
// so a keyless deploy runs at most one pumpdata row — the confirmed row by
// default, the server's baseline class.
func selectPumpdataRows(keyConfirmed, keyProcessed, keyShred string) (rows []pumpdataRow, dropped []string) {
	cands := []pumpdataRow{
		{"confirmed", keyConfirmed},
		{"processed", keyProcessed},
		{"shred", keyShred},
	}
	seen := map[string]string{} // key value -> the commitment that claimed it
	keylessRun := false
	for _, r := range cands {
		if r.key == "" {
			if r.commitment == "shred" {
				dropped = append(dropped, "shred: needs PUMPDATA_KEY_SHRED (keyless shred runs 15-minute previews with an hour cooldown)")
				continue
			}
			if keylessRun {
				dropped = append(dropped, r.commitment+": keyless allows one socket per IP and another pumpdata row already runs keyless")
				continue
			}
			keylessRun = true
			rows = append(rows, r)
			continue
		}
		if first, ok := seen[r.key]; ok {
			dropped = append(dropped, fmt.Sprintf("%s: same key value as the %s row; a free key holds one socket", r.commitment, first))
			continue
		}
		seen[r.key] = r.commitment
		rows = append(rows, r)
	}
	return
}

// spec returns the runner configuration for this feed. The dial function
// reads the URL at call time so a reconnect picks up the since_slot param.
func (p *pumpdataStream) spec() feedSpec {
	return feedSpec{
		key: feedKey{provider: "pumpdata", commitment: p.commitment},
		dial: func(ctx context.Context) (*websocket.Conn, error) {
			return defaultDialer(p.url())(ctx)
		},
		protocol: p.protocol,
	}
}

// protocol runs one connection of the stream. The runner owns reconnects.
func (p *pumpdataStream) protocol(ctx context.Context, conn *websocket.Conn, onLaunch func(string, time.Time, bool, string)) error {
	sess := p.ensureSession()
	now := time.Now
	if p.now != nil {
		now = p.now
	}

	// Upstream liveness, shred row only: the provider announces whether the
	// shred feed is live in hello (shred_live) and in feed frames. Count the
	// seconds it was not live; the last observed state is charged until the
	// next observation or the end of the connection. Repeated frames in the
	// same state do not move the interval.
	var liveKnown, live bool
	var liveSince time.Time
	markLive := func(v bool) {
		if liveKnown && live == v {
			return
		}
		at := now()
		if liveKnown && !live {
			shredDownSeconds.WithLabelValues("pumpdata", p.commitment).Add(at.Sub(liveSince).Seconds())
		}
		liveKnown, live, liveSince = true, v, at
	}
	defer func() {
		if liveKnown && !live {
			shredDownSeconds.WithLabelValues("pumpdata", p.commitment).Add(now().Sub(liveSince).Seconds())
		}
	}()

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		// The provider pings every 15s; 30s of silence means the socket
		// is a zombie and the read fails here.
		_ = conn.SetReadDeadline(time.Now().Add(30 * time.Second))
		// Stamp the arrival the moment the bytes land, before any
		// decoding: every feed is scored on the harness clock from the
		// same instant, decode time included.
		_, data, err := conn.ReadMessage()
		at := time.Now()
		if err != nil {
			if websocket.IsCloseError(err, 4002) {
				// The server closes 4002 right after session_end; treat a
				// missed frame as the same clean end.
				log.Printf("pumpdata/%s: session ended (4002)", p.commitment)
				return &errSessionEnd{wait: p.sessionEndWait()}
			} else if ctx.Err() == nil {
				log.Printf("pumpdata/%s: read: %v", p.commitment, err)
			}
			return err
		}
		var m pumpdataMsg
		if err := json.Unmarshal(data, &m); err != nil {
			// One undecodable frame must not drop a healthy socket; the
			// counter makes a protocol drift visible instead.
			log.Printf("pumpdata/%s: decode: %v", p.commitment, err)
			decodeErrors.WithLabelValues("pumpdata", p.commitment).Inc()
			continue
		}
		switch m.Type {
		case "hello":
			// Hello is where the row learns what it actually got: the
			// server silently serves confirmed data when a shred request is
			// not exposed, and would do the same if the processed feed were
			// ever withdrawn. A mismatch means the row would publish
			// another commitment's numbers: score nothing, let the runner's
			// backoff and health-0 take it from here.
			got := m.Commitment
			if got == "" && p.commitment == "confirmed" {
				got = "confirmed" // the confirmed hello carries no commitment field
			}
			if got != p.commitment {
				log.Printf("pumpdata/%s: hello commitment=%q, want %q; refusing to score", p.commitment, m.Commitment, p.commitment)
				return fmt.Errorf("pumpdata/%s: hello commitment %q, want %q", p.commitment, m.Commitment, p.commitment)
			}
			if p.commitment == "shred" {
				markLive(m.ShredLive)
			}
		case "create":
			if m.Mint == "" {
				continue
			}
			if sess.duplicate(m) {
				continue
			}
			if m.Slot > sess.lastSlot {
				sess.lastSlot = m.Slot
			}
			onLaunch(m.Mint, at, m.isReplayed(), m.Signature)
		case "feed":
			// {type:feed, commitment:shred, live:bool}: the provider's
			// upstream feed went down or came back. Only the shred row
			// tracks it; other rows treat it as a control frame.
			if p.commitment == "shred" && m.Commitment == "shred" {
				markLive(m.Live)
			}
		case "session_end":
			// The frame carries the provider's own reconnect policy; hand
			// it to the runner instead of the generic backoff. The applied
			// wait is logged so an absurd cooldown_sec is visible.
			wait := p.sessionEndWaitFor(m)
			log.Printf("pumpdata/%s: session ended, reconnecting in %s", p.commitment, wait)
			return &errSessionEnd{wait: wait}
		case "error":
			log.Printf("pumpdata/%s: server error frame", p.commitment)
		case "revert":
			// A shred event the provider flags as never landing. Counted
			// here; the ground truth never sees it because the chain never
			// confirms it.
			revertedTotal.WithLabelValues("pumpdata", p.commitment).Inc()
		case "ack", "ping", "replay_end":
			// Control frames. replay_end carries "replayed": <count>, a
			// number, which RawMessage absorbs without dropping the socket.
		default:
			// Unknown frame types are ignored: the protocol may grow.
		}
	}
}
