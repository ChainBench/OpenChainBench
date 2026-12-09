package collect

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const snapshotVersion = 1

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
	Sources         []Source
	CryptoReference map[string]bool
	Policy          Policy
	Now             func() time.Time
	Logger          *slog.Logger
	OnFailure       func(venue string, code snapshot.FetchErrorCode)
}

type Collector struct {
	cfg Config

	mu          sync.Mutex
	venues      map[string]venueState
	knownCrypto map[string]bool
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

func New(cfg Config) *Collector {
	return &Collector{
		cfg:         cfg,
		venues:      make(map[string]venueState, len(cfg.Sources)),
		knownCrypto: make(map[string]bool),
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
	if err != nil {
		c.recordFailure(src.Name(), err)
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.venues[src.Name()] = venueState{markets: markets, asOf: c.cfg.Now()}
	if c.cfg.CryptoReference[src.Name()] {
		for _, m := range markets {
			c.knownCrypto[m.Symbol] = true
		}
	}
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

func (c *Collector) Snapshot() snapshot.Snapshot {
	now := c.cfg.Now()
	c.mu.Lock()
	defer c.mu.Unlock()
	venues := make([]snapshot.VenueStatus, 0, len(c.cfg.Sources))
	markets := []snapshot.Market{}
	for _, src := range c.cfg.Sources {
		st := c.venues[src.Name()]
		venues = append(venues, c.status(src, st, now))
		if !st.asOf.IsZero() && now.Sub(st.asOf) <= c.cfg.Policy.DropAfter {
			markets = append(markets, c.listed(src.Name(), st.markets)...)
		}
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
	}
}

func (c *Collector) listed(venue string, markets []snapshot.Market) []snapshot.Market {
	if c.cfg.CryptoReference[venue] {
		return markets
	}
	kept := make([]snapshot.Market, 0, len(markets))
	for _, m := range markets {
		if c.knownCrypto[m.Symbol] {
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
