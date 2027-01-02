package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

const oursMarketsURL = "https://api.ours.meme/api/v1/markets"

type OursNativeSource struct {
	client *http.Client
	url    string
}

func NewOursNativeSource() *OursNativeSource {
	return &OursNativeSource{client: &http.Client{Timeout: 15 * time.Second}, url: oursMarketsURL}
}

func (s *OursNativeSource) Name() string { return srcOursNative }

type oursCohortMarket struct {
	Under         string  `json:"under"`
	Pool          float64 `json:"pool"`
	Vol24h        float64 `json:"vol24h"`
	OI            float64 `json:"oi"`
	FundingHourly float64 `json:"fundingHourly"`
}

type oursCohortResp struct {
	Data []oursCohortMarket `json:"data"`
}

type oursCohort struct {
	Volume      float64
	OI          float64
	TopVolume   float64
	Underlyings []string
	Deepest     map[string]oursCohortMarket
}

func oursAggregate(markets []oursCohortMarket) oursCohort {
	c := oursCohort{Deepest: map[string]oursCohortMarket{}}
	volumes := map[string]float64{}
	for _, m := range markets {
		base := baseSymbol(m.Under)
		if base == "" {
			continue
		}
		c.Volume += m.Vol24h
		c.OI += m.OI
		volumes[base] += m.Vol24h
		c.TopVolume = max(c.TopVolume, volumes[base])
		deepest, seen := c.Deepest[base]
		if !seen {
			c.Underlyings = append(c.Underlyings, base)
		}
		if !seen || m.Pool > deepest.Pool {
			c.Deepest[base] = m
		}
	}
	return c
}

func (s *OursNativeSource) Fetch() (*SourceResult, error) {
	res := newSourceResult()
	venue := "ours"

	body, err := s.get()
	if err != nil {
		perpCohortFetchErrors.WithLabelValues(venue, srcOursNative, classifyError(err.Error())).Inc()
		fmt.Printf("[perp-cohort][%s][%s] err: %v\n", venue, srcOursNative, err)
		return res, nil
	}
	var o oursCohortResp
	if err := json.Unmarshal(body, &o); err != nil {
		perpCohortFetchErrors.WithLabelValues(venue, srcOursNative, "parse").Inc()
		fmt.Printf("[perp-cohort][%s][%s] err parse: %v\n", venue, srcOursNative, err)
		return res, nil
	}
	c := oursAggregate(o.Data)
	if len(c.Underlyings) == 0 {
		perpCohortFetchErrors.WithLabelValues(venue, srcOursNative, "empty").Inc()
		fmt.Printf("[perp-cohort][%s][%s] err: no market listed\n", venue, srcOursNative)
		return res, nil
	}

	res.SetIfPositive(venue, mVolume24h, c.Volume)
	res.SetIfPositive(venue, mOI, c.OI)
	res.Set(venue, mActiveMarkets, float64(len(c.Underlyings)))
	res.SetIfPositive(venue, mTopVol24h, c.TopVolume)
	res.SetUnclassified(venue, c.Underlyings)
	for _, base := range []string{"BTC", "ETH", "SOL"} {
		if m, ok := c.Deepest[base]; ok {
			res.SetFunding(venue, base, fundingPoint{Bps24h: m.FundingHourly * 24 * 100, IntervalHours: 1})
		}
	}
	fmt.Printf("[perp-cohort][%s][%s] ok: markets=%d vol24h=%.0f oi=%.0f top24h=%.0f\n",
		venue, srcOursNative, len(c.Underlyings), c.Volume, c.OI, c.TopVolume)
	return res, nil
}

func (s *OursNativeSource) get() ([]byte, error) {
	req, err := http.NewRequest("GET", s.url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; OpenChainBench-PerpCohort/1.0; contact@openchainbench.com)")
	req.Header.Set("Accept", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request_error: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status_%d: %s", resp.StatusCode, truncate(string(body), 200))
	}
	return body, nil
}
