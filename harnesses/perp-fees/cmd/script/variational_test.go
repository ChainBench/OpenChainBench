package main

import (
	"encoding/json"
	"math"
	"net/http"
	"os"
	"sync/atomic"
	"testing"
	"time"
)

var variationalFrameTime = time.Date(2026, 12, 5, 20, 25, 0, 0, time.UTC)

func variationalFrame(t *testing.T) string {
	t.Helper()
	raw, err := os.ReadFile("testdata/variational-stats.json")
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func variationalAt(asset string, frame string, now time.Time) PerpSample {
	v := VenueConfig{Slug: "variational", Asset: asset, NotionalUSD: 1000}
	client := fakeExchange(map[string]string{"/metadata/v2/stats": frame})
	return fetchVariational(v, variationalStatsURL, client, now)
}

func TestFetchVariational_LiveFrame(t *testing.T) {
	s := variationalAt("ETH", variationalFrame(t), variationalFrameTime)
	if s.Err != "" {
		t.Fatalf("err = %s", s.Err)
	}
	if math.Abs(s.AllInBps-0.79768) > 1e-4 {
		t.Errorf("all_in=%v, want 0.79768", s.AllInBps)
	}
	if !near(s.FundingRatePerHrBps, 0.125) || s.FundingUnmeasured {
		t.Errorf("funding=%v unmeasured=%v, want 0.125 bps/h",
			s.FundingRatePerHrBps, s.FundingUnmeasured)
	}
	want := map[string]float64{"1000": 0.79768, "100000": 0.94962, "1000000": 12.04119}
	if len(s.Tiers) != len(want) || len(s.SkippedTiers) != 0 {
		t.Fatalf("tiers=%+v skipped=%v, want $1k, $100k, $1M", s.Tiers, s.SkippedTiers)
	}
	for _, tier := range s.Tiers {
		if math.Abs(tier.AllInBps-want[tier.Notional]) > 1e-4 {
			t.Errorf("tier $%s all_in=%v, want %v",
				tier.Notional, tier.AllInBps, want[tier.Notional])
		}
	}
}

func TestFetchVariational_HeadlineIsTheThousandQuote(t *testing.T) {
	s := variationalAt("RED", variationalFrame(t), variationalFrameTime)
	if s.Err != "" {
		t.Fatalf("err = %s", s.Err)
	}
	if math.Abs(s.AllInBps-65.97293) > 1e-4 {
		t.Errorf("all_in=%v, want 65.97293 from the $1k ask", s.AllInBps)
	}
	if len(s.SkippedTiers) != 1 || s.SkippedTiers[0] != "1000000" || len(s.Tiers) != 2 {
		t.Errorf("tiers=%+v skipped=%v, want $1M skipped only", s.Tiers, s.SkippedTiers)
	}
}

func TestFetchVariational_NoFundingLeavesItUnmeasured(t *testing.T) {
	frame := frameWith(t, "ETH-PERP", func(l *variationalListing) { l.Funding.IntervalSeconds = 0 })
	s := variationalAt("ETH", frame, variationalFrameTime)
	if s.Err != "" || !s.FundingUnmeasured {
		t.Errorf("err=%q unmeasured=%v, want a reading with funding unmeasured",
			s.Err, s.FundingUnmeasured)
	}
}

func TestFetchVariational_NoBaseQuoteUsesTheThousandMid(t *testing.T) {
	frame := frameWith(t, "RED-PERP", func(l *variationalListing) { l.Quotes.Base = nil })
	s := variationalAt("RED", frame, variationalFrameTime)
	if s.Err != "" || !near(s.MidPrice, 0.07349) || math.Abs(s.AllInBps-69.39720) > 1e-4 {
		t.Errorf("err=%q mid=%v all_in=%v, want mid 0.07349 and all-in 69.39720",
			s.Err, s.MidPrice, s.AllInBps)
	}
}

func frameWith(t *testing.T, ticker string, edit func(*variationalListing)) string {
	t.Helper()
	var stats variationalStats
	if err := json.Unmarshal([]byte(variationalFrame(t)), &stats); err != nil {
		t.Fatal(err)
	}
	for i := range stats.Listings {
		if stats.Listings[i].Ticker == ticker {
			edit(&stats.Listings[i])
		}
	}
	raw, err := json.Marshal(stats)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestFetchVariational_Outcomes(t *testing.T) {
	frame := variationalFrame(t)
	quoted := time.Date(2026, 12, 5, 20, 22, 20, 0, time.UTC)
	tests := []struct {
		name    string
		asset   string
		edit    func(*variationalListing)
		now     time.Time
		errType string
	}{
		{"unlisted asset", "NOPE", nil, variationalFrameTime, errTypeNotFound},
		{"quoted 14 min ago", "ETH", nil, quoted.Add(14 * time.Minute), ""},
		{"quoted 16 min ago", "ETH", nil, quoted.Add(16 * time.Minute), errTypeBadData},
		{"no base or $1k quote", "ETH", func(l *variationalListing) {
			l.Quotes.Base, l.Quotes.Size1k = nil, nil
		}, variationalFrameTime, errTypeBadData},
		{"no $1k quote", "ETH", func(l *variationalListing) {
			l.Quotes.Size1k = nil
		}, variationalFrameTime, errTypeBadData},
		{"zero base bid", "ETH", func(l *variationalListing) {
			l.Quotes.Base = &variationalQuote{Bid: 0, Ask: l.Quotes.Base.Ask}
		}, variationalFrameTime, errTypeBadData},
		{"zero base ask", "ETH", func(l *variationalListing) {
			l.Quotes.Base = &variationalQuote{Bid: l.Quotes.Base.Bid, Ask: 0}
		}, variationalFrameTime, errTypeBadData},
		{"zero $100k ask", "ETH", func(l *variationalListing) {
			l.Quotes.Size100k = &variationalQuote{Bid: l.Quotes.Size100k.Bid, Ask: 0}
		}, variationalFrameTime, errTypeBadData},
		{"crossed base quote", "ETH", func(l *variationalListing) {
			l.Quotes.Base = &variationalQuote{Bid: l.Quotes.Base.Ask + 1, Ask: l.Quotes.Base.Ask}
		}, variationalFrameTime, errTypeOther},
		{"$1k ask below the base mid", "ETH", func(l *variationalListing) {
			l.Quotes.Size1k = &variationalQuote{Bid: l.Quotes.Base.Bid - 2, Ask: l.Quotes.Base.Bid - 1}
		}, variationalFrameTime, errTypeOther},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := frame
			if tc.edit != nil {
				f = frameWith(t, "ETH-PERP", tc.edit)
			}
			s := variationalAt(tc.asset, f, tc.now)
			if s.ErrType != tc.errType || (tc.errType == "") != (s.Err == "") {
				t.Errorf("err=%q type=%q, want type %q", s.Err, s.ErrType, tc.errType)
			}
		})
	}
}

func TestFetchVariational_CrossedSizeSkipsThatTier(t *testing.T) {
	frame := frameWith(t, "ETH-PERP", func(l *variationalListing) {
		l.Quotes.Size1m = &variationalQuote{Bid: l.Quotes.Base.Bid - 2, Ask: l.Quotes.Base.Bid - 1}
	})
	s := variationalAt("ETH", frame, variationalFrameTime)
	if s.Err != "" || math.Abs(s.AllInBps-0.79768) > 1e-4 {
		t.Fatalf("err=%q all_in=%v, want the $1k reading", s.Err, s.AllInBps)
	}
	if len(s.Tiers) != 2 || len(s.SkippedTiers) != 1 || s.SkippedTiers[0] != "1000000" {
		t.Errorf("tiers=%+v skipped=%v, want $1M skipped only", s.Tiers, s.SkippedTiers)
	}
}

func TestFetchOne_RoutesVariational(t *testing.T) {
	cfg := loadConfig()
	venues := 0
	for _, v := range cfg.Venues {
		if v.Slug != "variational" {
			continue
		}
		venues++
		calls := new(atomic.Int32)
		down := &http.Client{
			Transport: statusTransport{status: http.StatusBadGateway, calls: calls},
		}
		s := fetchOne(v, cfg, down)
		if s.Err == "" || calls.Load() == 0 {
			t.Errorf("%s: err=%q calls=%d, want a failed stats call", v.Asset, s.Err, calls.Load())
		}
	}
	if venues == 0 {
		t.Error("no venue in the config")
	}
}
