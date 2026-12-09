package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestMakerAuditorTrust(t *testing.T) {
	cases := []struct {
		name     string
		outcomes []bool
		want     rejection
	}{
		{"no samples", nil, rejectMakerUnverified},
		{"nine matches", slices.Repeat([]bool{true}, makerAuditMinSamples-1), rejectMakerUnverified},
		{"ten matches", slices.Repeat([]bool{true}, makerAuditMinSamples), ""},
		{"nine of ten", append(slices.Repeat([]bool{true}, 9), false), ""},
		{"eight of ten", append(slices.Repeat([]bool{true}, 8), false, false), rejectMakerNotSigner},
		{"old misses leave the window", append(slices.Repeat([]bool{false}, 10), slices.Repeat([]bool{true}, makerAuditWindow)...), ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := newMakerAuditor(nil)
			for _, ok := range tc.outcomes {
				m.record("okx", "bnb", ok)
			}
			if got := m.trust("okx", "bnb"); got != tc.want {
				t.Errorf("trust = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestMakerAuditorTrust_PerChain(t *testing.T) {
	m := newMakerAuditor(nil)
	for range makerAuditMinSamples {
		m.record("okx", "bnb", true)
	}
	if got := m.trust("okx", "solana"); got != rejectMakerUnverified {
		t.Errorf("solana trust after bnb samples only = %q, want %q", got, rejectMakerUnverified)
	}
}

func TestMakerAudit_Compare(t *testing.T) {
	const region = "maker-audit-test"
	m := newMakerAuditor(func(_ context.Context, chain, hash string) (string, error) {
		if chain != "bnb" || hash != bnbFixtureHash {
			t.Errorf("signer asked for %s %s", chain, hash)
		}
		return "0xE0dbc2D44D6e2cCc86F47e0b61D7D864AeFf60Bb", nil
	})
	m.audit(context.Background(), makerAuditJob{chain: "bnb", region: region, hash: bnbFixtureHash, makers: map[string]string{
		"birdeye": bnbFixtureSigner,
		"okx":     bnbFixtureRouter,
	}})
	if got := testutil.ToFloat64(headLagMakerAudit.WithLabelValues("birdeye", "bnb", region, "match")); got != 1 {
		t.Errorf("birdeye matches = %v, want 1", got)
	}
	if got := testutil.ToFloat64(headLagMakerAudit.WithLabelValues("okx", "bnb", region, "mismatch")); got != 1 {
		t.Errorf("okx mismatches = %v, want 1", got)
	}
}

func TestMakerAuditOfferIsOnePerChainPerInterval(t *testing.T) {
	m := newMakerAuditor(nil)
	now := time.Now()
	job := makerAuditJob{chain: "bnb", hash: "a", makers: map[string]string{"okx": router}}
	m.offer(job, now)
	m.offer(job, now.Add(makerAuditEvery-time.Second))
	m.offer(makerAuditJob{chain: "base", hash: "b", makers: map[string]string{"okx": router}}, now)
	m.offer(job, now.Add(makerAuditEvery))
	if got := len(m.jobs); got != 3 {
		t.Errorf("queued %d audits, want 3 (bnb at 0, base at 0, bnb at the interval)", got)
	}
	if first := <-m.jobs; !first.due.Equal(now.Add(makerAuditDelay)) {
		t.Errorf("first audit due %v after the race closed, want %v so the RPC has indexed the transaction", first.due.Sub(now), makerAuditDelay)
	}
}

func TestRPCSignerReadsTheSigner(t *testing.T) {
	cases := []struct {
		chain, method, result, want string
	}{
		{"bnb", "eth_getTransactionByHash", `{"from":"0xe0dbc2d44d6e2ccc86f47e0b61d7d864aeff60bb","to":"0x2fba633d7b9bfe947cfa7d2d86aef05014b41024"}`, "0xe0dbc2d44d6e2ccc86f47e0b61d7d864aeff60bb"},
		{"solana", "getTransaction", `{"transaction":{"message":{"accountKeys":["8maKjpyc7CaRwxxzjAKmtgBbW7fUPxcqJebJLcXBgJQp","11111111111111111111111111111111"]}}}`, "8maKjpyc7CaRwxxzjAKmtgBbW7fUPxcqJebJLcXBgJQp"},
		{"bnb", "eth_getTransactionByHash", `null`, ""},
	}
	for _, tc := range cases {
		t.Run(tc.chain+" "+tc.want, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var req struct {
					Method string `json:"method"`
					Params []any  `json:"params"`
				}
				if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Method != tc.method || req.Params[0] != "HASH" {
					t.Errorf("request = %+v (%v), want %s on HASH", req, err, tc.method)
				}
				if tc.chain == "solana" && len(req.Params) > 1 {
					if v, _ := req.Params[1].(map[string]any)["maxSupportedTransactionVersion"].(float64); v < 1 {
						_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"error":{"code":-32015,"message":"Transaction version (1) is not supported by the requesting client"}}`))
						return
					}
				}
				_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":` + tc.result + `}`))
			}))
			defer srv.Close()
			t.Setenv("SIGNER_RPC_URL_"+map[string]string{"bnb": "BNB", "solana": "SOLANA"}[tc.chain], srv.URL)

			got, err := rpcSigner(srv.Client())(context.Background(), tc.chain, "HASH")
			if tc.want == "" {
				if err == nil {
					t.Errorf("signer = %q, want errTxNotFound", got)
				}
				return
			}
			if err != nil || got != tc.want {
				t.Errorf("signer = %q, %v, want %q", got, err, tc.want)
			}
		})
	}
}

func TestRPCSignerErrorHidesEndpoint(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	endpoint := srv.URL + "/?api-key=SECRET"
	srv.Close()
	t.Setenv("SIGNER_RPC_URL_BNB", endpoint)

	_, err := rpcSigner(http.DefaultClient)(context.Background(), "bnb", "HASH")

	if err == nil || strings.Contains(err.Error(), "SECRET") {
		t.Errorf("err = %v, want a failure that does not quote the endpoint", err)
	}
}

func TestMakerAuditFeedsTheCompleteRace(t *testing.T) {
	const region = "maker-audit-race-test"
	const first, second = "0x0a", "0x0b"
	withPoolTrades(t, func(p *refClock) {
		p.observe("bnb", first, time.Now())
		p.observe("bnb", second, time.Now())
	})
	b := newRaceBook(newMakerAuditor(func(context.Context, string, string) (string, error) { return signer, nil }))
	trustMakers(b, "bnb", "okx")
	for range makerAuditMinSamples - 1 {
		b.audit.record("birdeye", "bnb", true)
	}
	play := func(hash string) {
		t0 := time.Now()
		b.observe("birdeye", "bnb", region, hash, t0, 0)
		b.report("birdeye", "bnb", region, hash, t0, completeBNBReport())
		b.observe("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), 0)
		b.report("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), completeBNBReport())
		b.resolve(t0.Add(raceWindow + time.Second))
	}

	play(first)
	select {
	case job := <-b.audit.jobs:
		b.audit.audit(context.Background(), job)
	default:
		t.Fatal("the closed race queued no maker audit")
	}
	play(second)

	got := winnersOf(b.complete.history["bnb|"+region])
	if len(got) != 2 || got[0][0] != "okx" || got[1][0] != "birdeye" {
		t.Errorf("complete winners = %v, want [[okx] [birdeye]]: birdeye trusted once its tenth check matched", got)
	}
}
