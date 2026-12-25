package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

const userAgent = "OpenChainBench-privacy-rails/2 (+https://openchainbench.com)"

var httpClient = &http.Client{Timeout: 20 * time.Second}

// HTTPResult carries the body and a first classification. A route still
// reads the body to tell a refusal (the route's own error) from a quote.
type HTTPResult struct {
	Status int
	Body   []byte
	// Outcome is set when the transport alone decides it: outage for
	// network errors, timeouts and 5xx; rate_limited for 429. Empty means
	// the route answered and its body must be read.
	Outcome Outcome
	Reason  string
}

// netTimer collects the wall time of the HTTP calls one quote made, so the
// latency histogram times the route's API and nothing served from a cache.
type netTimer struct {
	calls int
	last  float64 // seconds, the final call: the one that answered the quote
}

type netTimerKey struct{}

func withNetTimer(ctx context.Context) (context.Context, *netTimer) {
	t := &netTimer{}
	return context.WithValue(ctx, netTimerKey{}, t), t
}

func doJSON(ctx context.Context, method, url string, body any, headers map[string]string) HTTPResult {
	if t, ok := ctx.Value(netTimerKey{}).(*netTimer); ok && t != nil {
		start := time.Now()
		defer func() {
			t.calls++
			t.last = time.Since(start).Seconds()
		}()
	}
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return HTTPResult{Outcome: OutcomeOutage, Reason: ReasonInternal}
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, rd)
	if err != nil {
		return HTTPResult{Outcome: OutcomeOutage, Reason: ReasonInternal}
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return HTTPResult{Outcome: OutcomeOutage, Reason: ReasonTimeout}
		}
		return HTTPResult{Outcome: OutcomeOutage, Reason: ReasonNetwork}
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return HTTPResult{Status: resp.StatusCode, Outcome: OutcomeOutage, Reason: ReasonNetwork}
	}
	r := HTTPResult{Status: resp.StatusCode, Body: b}
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		r.Outcome, r.Reason = OutcomeRateLimited, ReasonRateLimited
	case resp.StatusCode >= 500:
		r.Outcome, r.Reason = OutcomeOutage, ReasonHTTP5xx
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		// A keyless endpoint that starts asking for a credential is a
		// visible failure, never a silent key lookup.
		r.Outcome, r.Reason = OutcomeOutage, ReasonAuth
	}
	return r
}

// decode parses a route body; a body that is not the route's format is an
// outage (the route is not serving its API), not a refusal.
func decode(r HTTPResult, v any) error {
	if err := json.Unmarshal(r.Body, v); err != nil {
		return fmt.Errorf("unexpected body: %w", err)
	}
	return nil
}
