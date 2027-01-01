package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

// OursNativeSource reads Ours v1 (USDC-margined perp DEX on BNB Smart Chain)
// from its public markets endpoint:
//
//	GET https://api.ours.meme/api/v1/markets
//
// Each entry represents an active market (5 Pyth-powered 50x markets including
// 24/7 XAU Gold, BTC, ETH, BNB, SOL, plus permissionless isolated meme-perp
// markets). Closed or delisted markets are omitted from the active catalog.
type OursNativeSource struct {
	client *http.Client
}

func NewOursNativeSource() *OursNativeSource {
	return &OursNativeSource{client: &http.Client{Timeout: 15 * time.Second}}
}

func (s *OursNativeSource) Name() string { return srcOursNative }

type oursCohortResp struct {
	Code int `json:"code"`
	Data []struct {
		Sym           string  `json:"sym"`
		Under         string  `json:"under"`
		Official      bool    `json:"official"`
		Vol24h        float64 `json:"vol24h"`
		OI            float64 `json:"oi"`
		FundingHourly float64 `json:"fundingHourly"`
	} `json:"data"`
}

func (s *OursNativeSource) Fetch() (*SourceResult, error) {
	res := newSourceResult()
	venue := "ours"

	body, err := s.get("https://api.ours.meme/api/v1/markets")
	if err != nil {
		perpCohortFetchErrors.WithLabelValues(venue, srcOursNative, classifyError(err.Error())).Inc()
		fmt.Printf("[perp-cohort][%s][%s] err: %v\n", venue, srcOursNative, err)
		return res, nil
	}
	var o oursCohortResp
	if err := json.Unmarshal(body, &o); err != nil || len(o.Data) == 0 {
		perpCohortFetchErrors.WithLabelValues(venue, srcOursNative, "parse").Inc()
		fmt.Printf("[perp-cohort][%s][%s] err parse: %v (%d markets)\n", venue, srcOursNative, err, len(o.Data))
		return res, nil
	}

	var totalVol, totalOI, topVol float64
	var active int
	syms := make([]string, 0, len(o.Data))
	for _, m := range o.Data {
		if !m.Official {
			continue
		}
		active++
		totalVol += m.Vol24h
		totalOI += m.OI
		if m.Vol24h > topVol {
			topVol = m.Vol24h
		}
		base := baseSymbol(m.Under)
		if base == "" {
			base = baseSymbol(m.Sym)
		}
		syms = append(syms, base)
		switch base {
		case "BTC", "ETH", "SOL":
			res.SetFunding(venue, base, fundingPoint{Bps24h: m.FundingHourly * 24 * 100, IntervalHours: 1})
		}
	}

	if active == 0 {
		perpCohortFetchErrors.WithLabelValues(venue, srcOursNative, "empty").Inc()
		return res, nil
	}
	res.SetIfPositive(venue, mVolume24h, totalVol)
	res.SetIfPositive(venue, mOI, totalOI)
	res.SetIfPositive(venue, mActiveMarkets, float64(active))
	res.SetIfPositive(venue, mTopVol24h, topVol)
	res.SetUnclassified(venue, syms)
	fmt.Printf("[perp-cohort][%s][%s] ok: markets=%d vol24h=%.0f oi=%.0f top24h=%.0f\n",
		venue, srcOursNative, active, totalVol, totalOI, topVol)
	return res, nil
}

func (s *OursNativeSource) get(url string) ([]byte, error) {
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; OpenChainBench-PerpCohort/1.0; contact@openchainbench.com)")
	req.Header.Set("Accept", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request_error: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status_%d: %s", resp.StatusCode, truncate(string(body), 200))
	}
	return body, nil
}
