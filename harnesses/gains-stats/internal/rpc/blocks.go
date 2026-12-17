package rpc

import (
	"context"
	"errors"
	"fmt"
	"time"
)

var ErrOutsideBracket = errors.New("time outside the block bracket")

func (c *Client) FirstBlockAtOrAfter(
	ctx context.Context,
	t time.Time,
	lo, hi Header,
) (Header, error) {
	if !lo.Time.Before(t) {
		return lo, nil
	}
	if hi.Time.Before(t) {
		return Header{}, fmt.Errorf("%w: %s after block %d at %s", ErrOutsideBracket,
			t.Format(time.RFC3339), hi.Number, hi.Time.Format(time.RFC3339))
	}
	for step := 0; hi.Number-lo.Number > 1; step++ {
		h, err := c.HeaderAt(ctx, guess(lo, hi, t, step))
		if err != nil {
			return Header{}, fmt.Errorf("search block at %s: %w", t.Format(time.RFC3339), err)
		}
		if h.Time.Before(t) {
			lo = h
			continue
		}
		hi = h
	}
	return hi, nil
}

func guess(lo, hi Header, t time.Time, step int) uint64 {
	span := hi.Number - lo.Number
	mid := lo.Number + span/2
	elapsed := hi.Time.Sub(lo.Time)
	if step%2 == 0 && elapsed > 0 {
		frac := float64(t.Sub(lo.Time)) / float64(elapsed)
		mid = lo.Number + uint64(frac*float64(span))
	}
	return min(max(mid, lo.Number+1), hi.Number-1)
}
