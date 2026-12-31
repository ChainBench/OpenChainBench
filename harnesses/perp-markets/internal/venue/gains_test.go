package venue

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func TestGainsMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/trading-variables": "gains_trading_variables.json",
		"/charts":            "gains_charts.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewGains(srv.Client(), srv.URL, srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"MATIC/USD", "USD/JPY", "XAU/USD"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want delisted, non-USD and non-crypto pairs left out", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, BAT and BTCDEGEN", len(got))
	}
	btc := got["BTC/USD"]
	if !near(btc.MarkUsd, 47816.124) || btc.OpenInterestUsd != nil || btc.Funding != nil ||
		!near(btc.OpenInterestSplit.LongUsd, 158860.65284929555) ||
		!near(btc.OpenInterestSplit.ShortUsd, 145341.10931889724) {
		t.Fatalf("BTC = %+v, want both sides summed over every collateral in USD", btc)
	}
	if btc.Carry.IntervalHours != 1 || !near(btc.Carry.LongRate, 1.1885293960416e-05) ||
		!near(btc.Carry.ShortRate, -5.043063718620792e-06) {
		t.Fatalf(
			"BTC carry = %+v, want longs paying funding and borrow, shorts paid x L/S",
			*btc.Carry,
		)
	}
	degen := got["BTCDEGEN/USD"]
	if degen.Symbol != "BTC" || degen.UnitsPerContract != 1 || degen.Carry != nil {
		t.Fatalf("BTCDEGEN = %+v, want BTC and no carry on the v1 borrowing model", degen)
	}
}

func TestGainsFundingProjection(t *testing.T) {
	t.Parallel()
	lastUpdate := time.Unix(1_700_000_000, 0)
	year := 365 * 24 * time.Hour
	cases := []struct {
		name      string
		elapsed   time.Duration
		theta     string
		long      float64
		short     float64
		apr       bool
		wantLong  float64
		wantShort float64
	}{
		{"below theta keeps the stored rate", 24 * time.Hour, "1000", 6, 4, false, 0, 0},
		{"theta compared to the USD gap", year / 4, "150", 6, 4, false, 0.005, -0.005},
		{"drifts with the skew", year / 4, "0", 6, 4, false, 0.005, -0.005},
		{"stops at the cap", year, "0", 6, 4, false, 0.01, -0.01},
		{"shorts heavier pay longs", year / 4, "0", 4, 6, false, -0.005, 0.005},
		{"shorts heavier stop at the cap", year, "0", 4, 6, false, -0.01, 0.01},
		{"longs paid times S/L", year / 4, "0", 4, 6, true, -0.0075, 0.005},
		{"S/L multiplier capped at 100", year / 4, "0", 0.01, 6, true, -1, 0.01},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			f := gainsFunding{
				params: gainsFundingParams{
					SkewCoefficientPerYear:     "100000000000000000000000000",
					AbsoluteVelocityPerYearCap: "100000000",
					AbsoluteRatePerSecondCap:   "10000000000",
					ThetaThresholdUsd:          c.theta,
					FundingFeesEnabled:         true,
					AprMultiplierEnabled:       c.apr,
				},
				data: gainsFundingData{
					LastFundingRatePerSecondP: "0",
					LastFundingUpdateTs:       "1700000000",
				},
				longTokens: c.long, shortTokens: c.short, price: 100,
			}
			n := numbers{venueSymbol: "X/USD"}
			long, short := f.perSecond(&n, lastUpdate.Add(c.elapsed))
			if n.err != nil || !near(long, c.wantLong) || !near(short, c.wantShort) {
				t.Fatalf("per second = %v/%v (%v), want %v/%v",
					long, short, n.err, c.wantLong, c.wantShort)
			}
		})
	}
}

func gainsMarketsWith(
	t *testing.T,
	edit func(*gainsTradingVariables),
) ([]snapshot.Market, error) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", "gains_trading_variables.json"))
	if err != nil {
		t.Fatal(err)
	}
	var tv gainsTradingVariables
	if err := json.Unmarshal(raw, &tv); err != nil {
		t.Fatal(err)
	}
	edit(&tv)
	body, err := json.Marshal(tv)
	if err != nil {
		t.Fatal(err)
	}
	charts, err := os.ReadFile(filepath.Join("testdata", "gains_charts.json"))
	if err != nil {
		t.Fatal(err)
	}
	srv := serveBodies(t, map[string]string{
		"/trading-variables": string(body),
		"/charts":            string(charts),
	})
	return NewGains(srv.Client(), srv.URL, srv.URL).Markets(context.Background())
}

func usdcVault(tv *gainsTradingVariables) *gainsCollateral {
	i := slices.IndexFunc(tv.Collaterals, func(c gainsCollateral) bool {
		return c.Symbol == gainsCarryCollateral
	})
	return &tv.Collaterals[i]
}

func TestGains_Carry(t *testing.T) {
	t.Parallel()
	const btc, btcDegen, degenGroup = 0, 5, 14
	borrowPerHour := 634 / 1e10 / 100 * 3600
	cases := []struct {
		name   string
		edit   func(*gainsCollateral)
		symbol string
		want   *snapshot.Carry
	}{
		{
			name: "funding disabled leaves the borrow rate",
			edit: func(c *gainsCollateral) {
				c.FundingFees.PairParams[btc].FundingFeesEnabled = false
			},
			symbol: "BTC/USD",
			want: &snapshot.Carry{
				IntervalHours: 1,
				LongRate:      borrowPerHour,
				ShortRate:     borrowPerHour,
			},
		},
		{
			name: "v1 by its group fee alone",
			edit: func(c *gainsCollateral) {
				c.BorrowingFees.V1.Pairs[btcDegen].FeePerBlock = "0"
			},
			symbol: "BTCDEGEN/USD",
		},
		{
			name: "v1 by its pair fee alone",
			edit: func(c *gainsCollateral) {
				c.BorrowingFees.V1.Groups[degenGroup].FeePerBlock = "0"
			},
			symbol: "BTCDEGEN/USD",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			markets, err := gainsMarketsWith(t, func(tv *gainsTradingVariables) {
				c.edit(usdcVault(tv))
			})
			if err != nil {
				t.Fatal(err)
			}
			got := bySymbol(t, markets)[c.symbol].Carry
			if c.want == nil && got == nil {
				return
			}
			if c.want == nil || got == nil || got.IntervalHours != c.want.IntervalHours ||
				!near(got.LongRate, c.want.LongRate) || !near(got.ShortRate, c.want.ShortRate) {
				t.Fatalf("%s carry = %+v, want %+v", c.symbol, got, c.want)
			}
		})
	}
}

func TestGains_LadderGroups(t *testing.T) {
	t.Parallel()
	const btcDegen, degenGroup = 5, 11
	cases := []struct{ group, from string }{
		{"crypto-degen-ladder", "BTCDEGEN"},
		{"crypto-top-ladder", "BTC1000"},
	}
	for _, c := range cases {
		t.Run(c.group, func(t *testing.T) {
			t.Parallel()
			markets, err := gainsMarketsWith(t, func(tv *gainsTradingVariables) {
				tv.Groups[degenGroup].Name = c.group
				tv.Pairs[btcDegen].From = c.from
			})
			if err != nil {
				t.Fatal(err)
			}
			m := bySymbol(t, markets)[c.from+"/USD"]
			if m.Symbol != "BTC" || m.UnitsPerContract != 1 || !near(m.MarkUsd, 47816.124) {
				t.Fatalf("%s = %+v, want BTC at its full price", c.from, m)
			}
		})
	}
}

func TestGains_PairsWithoutPrice(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name    string
		pair    gainsPair
		wantErr bool
	}{
		{"blank pair is ignored", gainsPair{GroupIndex: "0"}, false},
		{"named pair fails the read", gainsPair{From: "NEW", To: "USD", GroupIndex: "0"}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			markets, err := gainsMarketsWith(t, func(tv *gainsTradingVariables) {
				tv.Pairs = append(tv.Pairs, c.pair, c.pair)
			})
			if (err != nil) != c.wantErr || (!c.wantErr && len(markets) != 4) {
				t.Fatalf("%d markets, err = %v, want error %v", len(markets), err, c.wantErr)
			}
		})
	}
}

func TestGains_NoUSDCVault(t *testing.T) {
	t.Parallel()
	_, err := gainsMarketsWith(t, func(tv *gainsTradingVariables) {
		tv.Collaterals = slices.DeleteFunc(tv.Collaterals, func(c gainsCollateral) bool {
			return c.Symbol == gainsCarryCollateral
		})
	})
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
		t.Fatalf("err = %v, want decode when the USDC vault is missing", err)
	}
}
