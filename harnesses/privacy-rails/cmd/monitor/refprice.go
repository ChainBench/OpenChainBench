package main

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"sync"
	"time"
)

// The reference mid every cost is measured against. Cost is "value lost
// between what leaves and what arrives, at the reference mid of the same
// snapshot", so the reference must be one snapshot shared by every route in
// a cycle, and it must be fresh: a stale mid would turn price drift into a
// fake cost (or a fake negative cost).
//
// Several public sources, read once per cycle. For each asset the reference
// is the median of the sources that answered in this snapshot. If none
// answered, the previous value is kept only while it is younger than
// MaxRefAge; after that the asset is stale and no cost is computed for it,
// which shows up as outcome="ref_stale" rather than as a number.

var refAssets = []string{"XMR", "ZEC", "BTC", "ETH", "USDT", "USDC", "SOL"}

// RefSnapshot is one reading of every reference.
type RefSnapshot struct {
	At      time.Time
	USD     map[string]float64 // asset -> mid in USD
	AgeS    map[string]float64 // asset -> seconds since the value was read
	Sources map[string]int     // asset -> number of sources in the median
}

// Price returns the mid for an asset when it is fresh enough.
func (r *RefSnapshot) Price(asset string) (float64, bool) {
	if r == nil {
		return 0, false
	}
	if asset == "USD" {
		return 1, true // the unit of account, not a reading
	}
	p, ok := r.USD[asset]
	if !ok || p <= 0 {
		return 0, false
	}
	// Age when the price is USED, not when the snapshot was taken: a route
	// walking its cells late in a cycle must not price against a mid that
	// has gone stale meanwhile.
	age := r.AgeS[asset]
	if !r.At.IsZero() {
		age += time.Since(r.At).Seconds()
	}
	if age > MaxRefAge.Seconds() {
		return 0, false
	}
	return p, true
}

// MaxRefAge is how old a reference may be before nothing is computed on it.
var MaxRefAge = 3 * time.Minute

type refSource struct {
	name  string
	fetch func(ctx context.Context) (map[string]float64, error)
}

type RefBook struct {
	mu      sync.Mutex
	last    map[string]float64
	lastAt  map[string]time.Time
	sources []refSource
}

func NewRefBook() *RefBook {
	return &RefBook{
		last:   map[string]float64{},
		lastAt: map[string]time.Time{},
		sources: []refSource{
			{"kraken", krakenRef},
			{"coinbase", coinbaseRef},
			{"coingecko", coingeckoRef},
			// A third order-book source, so XMR (absent from Coinbase) still
			// has a median of three rather than the mean of two.
			{"bitfinex", bitfinexRef},
		},
	}
}

// Snapshot reads every source once and returns the shared reference.
func (b *RefBook) Snapshot(ctx context.Context) *RefSnapshot {
	got := map[string][]float64{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, s := range b.sources {
		wg.Add(1)
		go func(s refSource) {
			defer wg.Done()
			c, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			m, err := s.fetch(c)
			refSourceUp.WithLabelValues(s.name).Set(boolGauge(err == nil))
			if err != nil {
				logf("ref %s: %v", s.name, err)
				return
			}
			mu.Lock()
			for k, v := range m {
				if v > 0 {
					got[k] = append(got[k], v)
				}
			}
			mu.Unlock()
		}(s)
	}
	wg.Wait()
	now := time.Now()
	b.mu.Lock()
	defer b.mu.Unlock()
	snap := &RefSnapshot{At: now, USD: map[string]float64{}, AgeS: map[string]float64{}, Sources: map[string]int{}}
	for _, a := range refAssets {
		if v := got[a]; len(v) > 0 {
			b.last[a] = median(v)
			b.lastAt[a] = now
		}
		if t, ok := b.lastAt[a]; ok {
			snap.USD[a] = b.last[a]
			snap.AgeS[a] = now.Sub(t).Seconds()
			snap.Sources[a] = len(got[a])
			refPriceUSD.WithLabelValues(a).Set(b.last[a])
			refAgeSeconds.WithLabelValues(a).Set(snap.AgeS[a])
			refSourceCount.WithLabelValues(a).Set(float64(len(got[a])))
		}
	}
	return snap
}

func median(v []float64) float64 {
	s := append([]float64(nil), v...)
	sort.Float64s(s)
	n := len(s)
	if n%2 == 1 {
		return s[n/2]
	}
	return (s[n/2-1] + s[n/2]) / 2
}

func atof(s string) (float64, error) { return strconv.ParseFloat(s, 64) }

// Kraken public ticker: mid of best bid and ask.
func krakenRef(ctx context.Context) (map[string]float64, error) {
	return parseKrakenTicker(doJSON(ctx, "GET", "https://api.kraken.com/0/public/Ticker?pair=XMRUSD,ZECUSD,XBTUSD,ETHUSD,USDTUSD,USDCUSD,SOLUSD", nil, nil))
}

var krakenPairs = map[string]string{"XXMRZUSD": "XMR", "XZECZUSD": "ZEC", "XXBTZUSD": "BTC",
	"XETHZUSD": "ETH", "USDTZUSD": "USDT", "USDCUSD": "USDC", "SOLUSD": "SOL"}

func parseKrakenTicker(r HTTPResult) (map[string]float64, error) {
	if r.Outcome != "" {
		return nil, fmt.Errorf("%s", r.Reason)
	}
	var body struct {
		Error  []string `json:"error"`
		Result map[string]struct {
			A []string `json:"a"`
			B []string `json:"b"`
		} `json:"result"`
	}
	if err := decode(r, &body); err != nil {
		return nil, err
	}
	out := map[string]float64{}
	for k, v := range body.Result {
		asset, ok := krakenPairs[k]
		if !ok || len(v.A) == 0 || len(v.B) == 0 {
			continue
		}
		a, e1 := atof(v.A[0])
		bb, e2 := atof(v.B[0])
		if e1 == nil && e2 == nil && a > 0 && bb > 0 {
			out[asset] = (a + bb) / 2
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("kraken: no pairs (%v)", body.Error)
	}
	return out, nil
}

// Coinbase Exchange public ticker. Coinbase lists no XMR.
func coinbaseRef(ctx context.Context) (map[string]float64, error) {
	out := map[string]float64{}
	for prod, asset := range map[string]string{"ZEC-USD": "ZEC", "BTC-USD": "BTC", "ETH-USD": "ETH", "USDT-USD": "USDT", "SOL-USD": "SOL"} {
		r := doJSON(ctx, "GET", "https://api.exchange.coinbase.com/products/"+prod+"/ticker", nil, nil)
		if r.Outcome != "" || r.Status != 200 {
			continue
		}
		var t struct {
			Bid string `json:"bid"`
			Ask string `json:"ask"`
		}
		if decode(r, &t) != nil {
			continue
		}
		a, e1 := atof(t.Ask)
		b, e2 := atof(t.Bid)
		if e1 == nil && e2 == nil && a > 0 && b > 0 {
			out[asset] = (a + b) / 2
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("coinbase: no products answered")
	}
	return out, nil
}

// CoinGecko simple price, the aggregate fallback. Last-trade based, so it
// is only ever one vote in the median.
func coingeckoRef(ctx context.Context) (map[string]float64, error) {
	ids := map[string]string{"monero": "XMR", "zcash": "ZEC", "bitcoin": "BTC", "ethereum": "ETH",
		"tether": "USDT", "usd-coin": "USDC", "solana": "SOL"}
	r := doJSON(ctx, "GET", "https://api.coingecko.com/api/v3/simple/price?ids=monero,zcash,bitcoin,ethereum,tether,usd-coin,solana&vs_currencies=usd", nil, nil)
	if r.Outcome != "" {
		return nil, fmt.Errorf("%s", r.Reason)
	}
	var body map[string]map[string]float64
	if err := decode(r, &body); err != nil {
		return nil, err
	}
	out := map[string]float64{}
	for id, asset := range ids {
		if v := body[id]["usd"]; v > 0 {
			out[asset] = v
		}
	}
	return out, nil
}

// Bitfinex public tickers: [SYMBOL, BID, BID_SIZE, ASK, ...], mid of bid/ask.
func bitfinexRef(ctx context.Context) (map[string]float64, error) {
	r := doJSON(ctx, "GET", "https://api-pub.bitfinex.com/v2/tickers?symbols=tXMRUSD,tZECUSD,tBTCUSD,tETHUSD,tSOLUSD", nil, nil)
	return parseBitfinexTickers(r)
}

func parseBitfinexTickers(r HTTPResult) (map[string]float64, error) {
	if r.Outcome != "" {
		return nil, fmt.Errorf("%s", r.Reason)
	}
	var rows [][]any
	if err := decode(r, &rows); err != nil {
		return nil, err
	}
	sym := map[string]string{"tXMRUSD": "XMR", "tZECUSD": "ZEC", "tBTCUSD": "BTC", "tETHUSD": "ETH", "tSOLUSD": "SOL"}
	out := map[string]float64{}
	for _, row := range rows {
		if len(row) < 4 {
			continue
		}
		name, _ := row[0].(string)
		bid, ok1 := row[1].(float64)
		ask, ok2 := row[3].(float64)
		if a, ok := sym[name]; ok && ok1 && ok2 && bid > 0 && ask > 0 {
			out[a] = (bid + ask) / 2
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("bitfinex: no tickers")
	}
	return out, nil
}
