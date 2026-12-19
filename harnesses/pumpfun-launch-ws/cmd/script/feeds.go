package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math/rand"
	"time"

	"github.com/gorilla/websocket"
)

// errSessionEnd is returned by a protocol when the provider cleanly ended
// the session and states its own reconnect policy (pumpdata keyless quota
// windows). The runner waits that long inside the disconnect window instead
// of the generic backoff, so a mandated wait is not turned into a dial
// storm against the provider.
type errSessionEnd struct{ wait time.Duration }

func (e *errSessionEnd) Error() string {
	return fmt.Sprintf("session ended, reconnect in %s", e.wait)
}

// feedSpec is the runner configuration for one feed.
type feedSpec struct {
	key      feedKey
	dial     func(ctx context.Context) (*websocket.Conn, error)
	protocol func(ctx context.Context, conn *websocket.Conn, onLaunch func(string, time.Time, bool, string)) error
}

// feedRunner drives one feed: dial, run the provider protocol, reconnect
// with backoff, and account every disconnect window.
type feedRunner struct {
	spec    feedSpec
	book    *RaceBook
	discSec func(feedKey, float64) // publishes disconnected_seconds_total
	health  func(feedKey, bool)    // publishes feed_health
}

// shortSession bounds a clean session end that counts as a real session.
// A session that ends almost at once with "reconnect at once" is the server
// refusing us, not a session ending: after a few in a row, fall back to the
// backoff instead of a dial storm.
const shortSession = 10 * time.Second

func runFeed(ctx context.Context, r feedRunner, out chan<- arrival) {
	k := r.spec.key
	backoff := time.Second
	var downFrom time.Time // zero while the feed is up
	var connAt time.Time   // when the current connection came up
	shortEnds := 0         // consecutive session ends that arrived almost at once
	for {
		if ctx.Err() != nil {
			return
		}
		conn, err := r.spec.dial(ctx)
		if err != nil {
			// A feed that never reached a connection has no window to
			// close: it simply misses, which is the honest signal.
			log.Printf("%s: dial: %v", k, err)
			if !sleepCtx(ctx, backoffWithJitter(backoff)) {
				return
			}
			backoff = nextBackoff(backoff)
			continue
		}
		backoff = time.Second
		connAt = time.Now()
		// The dial succeeded. If a disconnect window is open, this is a
		// reconnect: close the window and publish the downtime.
		if !downFrom.IsZero() {
			feedReconnects.WithLabelValues(k.String()).Inc()
			r.book.ObserveReconnect(k, time.Now())
			r.discSec(k, time.Since(downFrom).Seconds())
			downFrom = time.Time{}
		}
		r.health(k, true)

		// The protocol runs until the connection dies or ctx is done.
		// Zombie-socket detection is the protocol's per-read deadline,
		// reset on every frame: a runner-level timer that fires on a
		// fixed schedule would kill healthy-but-quiet feeds.
		done := make(chan error, 1)
		go func() {
			done <- r.spec.protocol(ctx, conn, func(mint string, at time.Time, replayed bool, sig string) {
				select {
				case out <- arrival{key: k, mint: mint, at: at, replayed: replayed, sig: sig}:
				case <-ctx.Done():
				}
			})
		}()

		var protoErr error
		protoDone := false
		select {
		case protoErr = <-done:
			protoDone = true
		case <-ctx.Done():
			protoErr = ctx.Err()
		}
		conn.Close()
		if protoErr != nil && ctx.Err() == nil {
			log.Printf("%s: connection ended: %v", k, protoErr)
		}
		if !protoDone {
			<-done // the protocol goroutine always finishes; never leak it
		}
		if ctx.Err() != nil {
			return
		}

		// Open the disconnect window now; the race book uses it to exclude
		// launches whose report could not arrive on time, and the metrics
		// layer publishes disconnected_seconds_total when it closes.
		downFrom = time.Now()
		r.book.ObserveDisconnect(k, downFrom)
		r.health(k, false)

		// Wait: the provider's own policy for a clean session end, else
		// the generic backoff. "Reconnect at once" is the provider's policy
		// for a session that ended on schedule; a session that ended almost
		// at once with the same frame is a refusal, and after a few in a
		// row a jittered ~1s wait replaces the instant reconnect (the dial
		// reset keeps it from escalating; a bounded ~1 Hz is enough).
		wait := backoffWithJitter(backoff)
		var se *errSessionEnd
		if errors.As(protoErr, &se) {
			wait = se.wait
			if wait == 0 && time.Since(connAt) < shortSession {
				shortEnds++
				if shortEnds >= 3 {
					wait = backoffWithJitter(backoff)
				}
			} else {
				shortEnds = 0
			}
		} else {
			backoff = nextBackoff(backoff)
			shortEnds = 0
		}
		if !sleepCtx(ctx, wait) {
			return
		}
	}
}

type arrival struct {
	key      feedKey
	mint     string
	at       time.Time
	replayed bool
	sig      string // transaction signature, when the feed carries one
}

func nextBackoff(d time.Duration) time.Duration {
	if d < 30*time.Second {
		return d * 2
	}
	return d
}

func backoffWithJitter(d time.Duration) time.Duration {
	if d <= 0 {
		return 0
	}
	jitter := time.Duration(rand.Int63n(int64(d / 4)))
	return d - d/8 + jitter
}

// defaultDialer is the shared dial function: 10s timeout, no extra headers.
func defaultDialer(url string) func(context.Context) (*websocket.Conn, error) {
	return func(ctx context.Context) (*websocket.Conn, error) {
		cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		conn, _, err := websocket.DefaultDialer.DialContext(cctx, url, nil)
		if err != nil {
			return nil, err
		}
		return conn, nil
	}
}
