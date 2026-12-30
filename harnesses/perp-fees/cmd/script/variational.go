package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"
)

const (
	variationalStatsURL = "https://omni-client-api.prod.ap-northeast-1.variational.io" +
		"/metadata/v2/stats"
	variationalTakerBps    = 0.0
	variationalMaxQuoteAge = 15 * time.Minute
)

var errStaleQuote = errors.New("stale_quote")

type variationalQuote struct {
	Bid flexFloat `json:"bid"`
	Ask flexFloat `json:"ask"`
}

type variationalListing struct {
	Ticker  string `json:"ticker"`
	Funding struct {
		Last struct {
			IntervalRate *flexFloat `json:"interval_rate"`
		} `json:"last"`
		IntervalSeconds float64 `json:"interval_seconds"`
	} `json:"funding"`
	Quotes struct {
		UpdatedAt time.Time         `json:"updated_at"`
		Base      *variationalQuote `json:"base"`
		Size1k    *variationalQuote `json:"size_1k"`
		Size100k  *variationalQuote `json:"size_100k"`
		Size1m    *variationalQuote `json:"size_1m"`
	} `json:"quotes"`
}

type variationalStats struct {
	Listings []variationalListing `json:"listings"`
}

func fetchVariational(
	v VenueConfig,
	url string,
	client *http.Client,
	now time.Time,
) PerpSample {
	return timedFetch(v, now, func(ctx context.Context, s *PerpSample) error {
		var stats variationalStats
		if err := getJSON(ctx, client, url, &stats); err != nil {
			return err
		}
		return applyVariationalListing(s, stats, v, now)
	})
}

func applyVariationalListing(
	s *PerpSample,
	stats variationalStats,
	v VenueConfig,
	now time.Time,
) error {
	l, err := findVariationalListing(stats, v.Asset)
	if err != nil {
		return err
	}
	if age := now.Sub(l.Quotes.UpdatedAt); age > variationalMaxQuoteAge {
		return fmt.Errorf("%w: quoted %s ago", errStaleQuote, age.Round(time.Second))
	}
	mid, err := variationalMid(cmp.Or(l.Quotes.Base, l.Quotes.Size1k))
	if err != nil {
		return err
	}
	bySize := map[float64]*variationalQuote{
		1000:    l.Quotes.Size1k,
		100000:  l.Quotes.Size100k,
		1000000: l.Quotes.Size1m,
	}
	headline, ok := bySize[v.NotionalUSD]
	if !ok || headline == nil {
		return fmt.Errorf("%w: no $%s quote", errMalformedBook, notionalLabel(v.NotionalUSD))
	}
	s.MidPrice = mid
	s.TakerFeeBps = variationalTakerBps
	if s.SpreadBps, err = variationalSpreadBps(headline, mid); err != nil {
		return err
	}
	s.AllInBps = s.TakerFeeBps + s.SpreadBps
	if err := applyVariationalTiers(s, bySize, mid); err != nil {
		return err
	}
	s.FundingRatePerHrBps, s.FundingUnmeasured = variationalFundingPerHourBps(l)
	return nil
}

func findVariationalListing(stats variationalStats, asset string) (variationalListing, error) {
	ticker := asset + "-PERP"
	for _, l := range stats.Listings {
		if l.Ticker == ticker {
			return l, nil
		}
	}
	return variationalListing{}, fmt.Errorf("%w: %s", errAssetNotFound, ticker)
}

func variationalMid(base *variationalQuote) (float64, error) {
	if base == nil {
		return 0, fmt.Errorf("%w: no base or $1000 quote", errMalformedBook)
	}
	bid, ask := float64(base.Bid), float64(base.Ask)
	if bid <= 0 || ask <= 0 {
		return 0, errMalformedBook
	}
	return bookMid(bid, ask)
}

func variationalSpreadBps(q *variationalQuote, mid float64) (float64, error) {
	ask := float64(q.Ask)
	if ask <= 0 {
		return 0, errMalformedBook
	}
	if ask < mid {
		return 0, fmt.Errorf("%w: ask %.4f below mid %.4f", errCrossedBook, ask, mid)
	}
	return (ask - mid) / mid * bpsPerUnit, nil
}

func applyVariationalTiers(
	s *PerpSample,
	bySize map[float64]*variationalQuote,
	mid float64,
) error {
	for _, n := range tierNotionals {
		q, quotedSize := bySize[n]
		if !quotedSize {
			continue
		}
		if q == nil {
			s.SkippedTiers = append(s.SkippedTiers, notionalLabel(n))
			continue
		}
		spread, err := variationalSpreadBps(q, mid)
		if errors.Is(err, errCrossedBook) {
			s.SkippedTiers = append(s.SkippedTiers, notionalLabel(n))
			continue
		}
		if err != nil {
			return err
		}
		s.Tiers = append(s.Tiers, TierSample{
			Notional:  notionalLabel(n),
			SpreadBps: spread,
			AllInBps:  s.TakerFeeBps + spread,
		})
	}
	return nil
}

func variationalFundingPerHourBps(l variationalListing) (float64, bool) {
	rate := l.Funding.Last.IntervalRate
	if rate == nil || l.Funding.IntervalSeconds <= 0 {
		return 0, true
	}
	hours := l.Funding.IntervalSeconds / time.Hour.Seconds()
	return float64(*rate) / hours * bpsPerUnit, false
}
