package main

import (
	"context"
	"log"
	"sync"
	"time"
)

// commitmentSampler validates what each feed claims to deliver. For every
// report that carries a transaction signature it reads the chain's own
// confirmation status for that transaction back over JSON-RPC and counts it
// into commitmentAtReceipt. Sampling is deterministic: the nth
// signature-carrying report of a feed is sampled when n % sampleEvery == 0
// — no randomness, no injection, replay-safe across restarts.
//
// Only signature-carrying reports are sampled. PumpPortal, PumpAPI,
// Bitquery and Solana Tracker create events carry one. pumpdata.fun create events carry it only when the
// socket asks for sigs=1, and the pumpdata server holds sigs=1 clients up
// to 500ms waiting for the signature to land, so the harness never asks: a
// hold that long would corrupt the arrival latency the row exists to
// measure.
// The pumpdata rows are therefore not sampled; commitmentSampleDropped
// counts them instead of leaving commitmentAtReceipt silently empty.
type commitmentSampler struct {
	fetch func(ctx context.Context, sig string) (string, error)

	mu   sync.Mutex
	last time.Time       // start of the last sample RPC; the rate-limit gate
	seen map[feedKey]int // signature-carrying reports per feed
	now  func() time.Time
}

const (
	sampleEvery      = 10                     // deterministic one-in-ten per feed
	sampleMinSpan    = 500 * time.Millisecond // shared rate limit across feeds
	sampleRPCTimeout = 5 * time.Second        // a hung RPC must not pile up goroutines
)

func newCommitmentSampler(fetch func(ctx context.Context, sig string) (string, error)) *commitmentSampler {
	return &commitmentSampler{fetch: fetch, seen: map[feedKey]int{}, now: time.Now}
}

// maybe decides one arrival: sample it, or count why it was not. Replayed
// arrivals are skipped by design — a catch-up report reads confirmed or
// finalized whatever the feed's class, so it would pollute the distribution.
// Rate-limited samples are dropped, never deferred: deferring the read by
// the rate-limit span would bias the status toward confirmed.
func (s *commitmentSampler) maybe(ctx context.Context, a arrival) {
	switch {
	case a.replayed:
		s.drop(a, "replayed")
		return
	case a.sig == "":
		s.drop(a, "no_signature")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seen[a.key]++
	if s.seen[a.key]%sampleEvery != 0 {
		return
	}
	now := s.now()
	if !s.last.IsZero() && now.Sub(s.last) < sampleMinSpan {
		s.drop(a, "rate_limited")
		return
	}
	s.last = now
	go s.sample(ctx, a)
}

func (s *commitmentSampler) drop(a arrival, reason string) {
	commitmentSampleDropped.WithLabelValues(a.key.provider, a.key.commitment, reason).Inc()
}

func (s *commitmentSampler) sample(ctx context.Context, a arrival) {
	cctx, cancel := context.WithTimeout(ctx, sampleRPCTimeout)
	defer cancel()
	status, err := s.fetch(cctx, a.sig)
	if err != nil {
		// An RPC error says nothing about the feed; log it, count nothing.
		log.Printf("commitment sample %s/%s %s: %v", a.key.provider, a.key.commitment, a.sig, err)
		return
	}
	commitmentAtReceipt.WithLabelValues(a.key.provider, a.key.commitment, status).Inc()
}

// signatureStatusRPC maps one signature to the chain's confirmation status
// through the RPC node. The reading is the node's view at answer time — one
// round trip after the report was received — so it says what the
// transaction's commitment level is now, not what it was at receipt; the
// node's quality and region are part of the measurement. A failed
// transaction still carries its confirmationStatus and is recorded as-is:
// failure semantics belong to the race book's unconfirmed reports, not to
// this distribution.
func signatureStatusRPC(client *rpcClientImpl) func(context.Context, string) (string, error) {
	return func(ctx context.Context, sig string) (string, error) {
		var res struct {
			Value []struct {
				ConfirmationStatus string `json:"confirmationStatus"`
			} `json:"value"`
		}
		if err := client.call(ctx, "getSignatureStatuses", []any{[]string{sig}}, &res); err != nil {
			return "", err
		}
		if len(res.Value) == 0 || res.Value[0].ConfirmationStatus == "" {
			return "unknown", nil // the node has not seen the transaction yet
		}
		// Whitelist the RPC spec's three values: a nonconforming node must
		// not inject arbitrary label values into the metric.
		switch res.Value[0].ConfirmationStatus {
		case "processed", "confirmed", "finalized":
			return res.Value[0].ConfirmationStatus, nil
		}
		return "unknown", nil
	}
}
