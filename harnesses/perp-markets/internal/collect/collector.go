package collect

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	snapshotVersion   = 1
	referenceMarkBand = 0.20
)

type Source interface {
	Name() string
	Kind() snapshot.VenueKind
	Markets(ctx context.Context) ([]snapshot.Market, error)
}

type Policy struct {
	FetchTimeout time.Duration
	StaleAfter   time.Duration
	DropAfter    time.Duration
}

type Config struct {
	Sources   []Source
	Policy    Policy
	Now       func() time.Time
	Logger    *slog.Logger
	OnFailure func(venue string, code snapshot.FetchErrorCode)
}

type referenceSource struct{ Source }

func Reference(src Source) Source { return referenceSource{src} }

func isReference(src Source) bool {
	_, ok := src.(referenceSource)
	return ok
}

type Collector struct {
	cfg Config

	mu     sync.Mutex
	venues map[string]venueState
}

type venueState struct {
	markets   []snapshot.Market
	asOf      time.Time
	lastError *snapshot.FetchErrorCode
}

type codedError interface {
	FetchCode() snapshot.FetchErrorCode
}

type noMarketsError struct{}

func (noMarketsError) Error() string { return "venue listed no market" }

func (noMarketsError) FetchCode() snapshot.FetchErrorCode { return snapshot.FetchErrorCodeDecode }

type unencodableError struct{ err error }

func (e unencodableError) Error() string {
	return fmt.Sprintf("venue rows cannot be encoded: %v", e.err)
}

func (e unencodableError) Unwrap() error { return e.err }

func (unencodableError) FetchCode() snapshot.FetchErrorCode { return snapshot.FetchErrorCodeDecode }

func encodable(markets []snapshot.Market) error {
	if _, err := json.Marshal(markets); err != nil {
		return unencodableError{err}
	}
	return nil
}

func New(cfg Config) *Collector {
	return &Collector{
		cfg:    cfg,
		venues: make(map[string]venueState, len(cfg.Sources)),
	}
}

func (c *Collector) Run(ctx context.Context, every time.Duration) {
	var wg sync.WaitGroup
	for _, src := range c.cfg.Sources {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ticker := time.NewTicker(every)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					c.Poll(ctx, src)
				}
			}
		}()
	}
	wg.Wait()
}

func (c *Collector) PollAll(ctx context.Context) {
	var wg sync.WaitGroup
	for _, src := range c.cfg.Sources {
		wg.Add(1)
		go func() {
			defer wg.Done()
			c.Poll(ctx, src)
		}()
	}
	wg.Wait()
}

func (c *Collector) Poll(ctx context.Context, src Source) {
	fetchCtx, cancel := context.WithTimeout(ctx, c.cfg.Policy.FetchTimeout)
	defer cancel()
	markets, err := src.Markets(fetchCtx)
	if ctx.Err() != nil {
		return
	}
	if err == nil && len(markets) == 0 {
		err = noMarketsError{}
	}
	if err == nil {
		err = encodable(markets)
	}
	if err != nil {
		c.recordFailure(src.Name(), err)
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.venues[src.Name()] = venueState{markets: markets, asOf: c.cfg.Now()}
}

func (c *Collector) recordFailure(venue string, err error) {
	code := codeOf(err)
	c.cfg.Logger.Warn("venue fetch failed", "venue", venue, "code", code, "err", err)
	c.cfg.OnFailure(venue, code)
	c.mu.Lock()
	defer c.mu.Unlock()
	st := c.venues[venue]
	st.lastError = &code
	c.venues[venue] = st
}

func codeOf(err error) snapshot.FetchErrorCode {
	var coded codedError
	if errors.As(err, &coded) {
		return coded.FetchCode()
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return snapshot.FetchErrorCodeTimeout
	}
	return snapshot.FetchErrorCodeUnreachable
}

func (c *Collector) Snapshot() (snapshot.Snapshot, map[string]int) {
	now := c.cfg.Now()
	c.mu.Lock()
	defer c.mu.Unlock()
	medians := c.referenceMarks(now)
	venues := make([]snapshot.VenueStatus, 0, len(c.cfg.Sources))
	markets := []snapshot.Market{}
	filtered := make(map[string]int)
	for _, src := range c.cfg.Sources {
		st := c.venues[src.Name()]
		venues = append(venues, c.status(src, st, now))
		rows := c.published(st, now)
		if isReference(src) {
			markets = append(markets, rows...)
			continue
		}
		kept := keepReferenced(rows, medians)
		filtered[src.Name()] = len(rows) - len(kept)
		markets = append(markets, kept...)
	}
	slices.SortStableFunc(markets, func(a, b snapshot.Market) int {
		return cmp.Or(
			cmp.Compare(a.Venue, b.Venue),
			cmp.Compare(a.Symbol, b.Symbol),
			cmp.Compare(a.VenueSymbol, b.VenueSymbol),
		)
	})
	return snapshot.Snapshot{
		Version:     snapshotVersion,
		GeneratedAt: now.UTC(),
		Venues:      venues,
		Markets:     markets,
	}, filtered
}

func (c *Collector) published(st venueState, now time.Time) []snapshot.Market {
	if st.asOf.IsZero() || now.Sub(st.asOf) > c.cfg.Policy.DropAfter {
		return nil
	}
	return st.markets
}

func (c *Collector) referenceMarks(now time.Time) map[string]float64 {
	marks := make(map[string][]float64)
	for _, src := range c.cfg.Sources {
		if !isReference(src) {
			continue
		}
		for _, m := range c.published(c.venues[src.Name()], now) {
			marks[m.Symbol] = append(marks[m.Symbol], m.MarkUsd)
		}
	}
	medians := make(map[string]float64, len(marks))
	for symbol, prices := range marks {
		medians[symbol] = median(prices)
	}
	return medians
}

func median(prices []float64) float64 {
	slices.Sort(prices)
	mid := len(prices) / 2
	if len(prices)%2 == 1 {
		return prices[mid]
	}
	return (prices[mid-1] + prices[mid]) / 2
}

func keepReferenced(markets []snapshot.Market, medians map[string]float64) []snapshot.Market {
	kept := make([]snapshot.Market, 0, len(markets))
	for _, m := range markets {
		ref, listed := medians[m.Symbol]
		if listed && math.Abs(m.MarkUsd/ref-1) <= referenceMarkBand {
			kept = append(kept, m)
		}
	}
	return kept
}

func (c *Collector) status(src Source, st venueState, now time.Time) snapshot.VenueStatus {
	status := snapshot.VenueStatus{
		Venue:     src.Name(),
		Kind:      src.Kind(),
		Stale:     st.asOf.IsZero() || now.Sub(st.asOf) > c.cfg.Policy.StaleAfter,
		LastError: st.lastError,
	}
	if !st.asOf.IsZero() {
		asOf := st.asOf.UTC()
		status.AsOf = &asOf
	}
	return status
}
