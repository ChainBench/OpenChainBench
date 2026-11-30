package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// The subscription must name the same pool the race scores on each chain,
// or every Metastreams emission is off-pool and nothing is measured.
func TestMetastreamsPoolsMatchBenchPools(t *testing.T) {
	bench := map[string]string{}
	for _, p := range headLagPools {
		bench[p.ChainName] = p.Address
	}
	for _, c := range metastreamsChains {
		want, ok := bench[c.ChainName]
		if !ok {
			t.Fatalf("%s is not a bench chain", c.ChainName)
		}
		if want != c.Pool {
			t.Errorf("%s: subscribes to %s, bench pool is %s", c.ChainName, c.Pool, want)
		}
	}
}

func TestMetastreamsHandleTradeRacesHash(t *testing.T) {
	const evm = "0xAB12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12"
	const sol = "5cyZDmq8vkyTnPvTAjDDrM2smLhQrzxpCRYqtWRbyWFiSDrBcN2pVKBcDCd49aZoNgdqFJ7uXQiSy6BzVYQ1rC3y"
	cases := []struct {
		name  string
		chain string
		data  string
		want  string
	}{
		{"fastSwaps txHash", "bnb",
			`{"chain":"bsc","txHash":"` + evm + `"}`, strings.ToLower(evm)},
		{"fastSwaps removed", "robinhood",
			`{"chain":"robinhood","txHash":"` + evm + `","removed":true}`, ""},
		{"both hash fields", "bnb",
			`{"chain":"bsc","transactionHash":"` + evm + `","txHash":"` + evm + `"}`, strings.ToLower(evm)},
		{"blank transactionHash", "robinhood",
			`{"chain":"robinhood","transactionHash":" ","txHash":"` + evm + `"}`, strings.ToLower(evm)},
		{"trades solana", "solana",
			`{"chain":"solana","transactionHash":"` + sol + `"}`, sol},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			savedRace, savedPending := race, pending
			race, pending = newTestBook(), &pendingQueue{}
			t.Cleanup(func() { race, pending = savedRace, savedPending })

			var f metastreamsFrame
			raw := `{"type":"update","channel":"spot.fastSwaps","data":` + tc.data + `}`
			if err := json.Unmarshal([]byte(raw), &f); err != nil {
				t.Fatalf("frame did not decode: %v", err)
			}
			metastreamsHandleTrade(&Config{MonitorRegion: "eu-west"}, tc.chain, f.Data, time.Now())

			var got []string
			for k := range race.entries {
				got = append(got, k)
			}
			var want []string
			if tc.want != "" {
				want = []string{raceKey(tc.chain, "eu-west", tc.want)}
			}
			if !slices.Equal(got, want) {
				t.Errorf("races opened = %q, want %q", got, want)
			}
		})
	}
}

func TestMetastreamsResolveRoute(t *testing.T) {
	const directURL = "wss://stream-eu.metastreams.io:9443/v1/stream"
	cases := []struct {
		name         string
		status       int
		body         string
		want         metastreamsRoute
		wantErr      bool
		unauthorized bool
	}{
		{
			name:   "direct",
			status: http.StatusCreated,
			body:   `{"url":"` + directURL + `","token":"metaconnect_x","expiresAt":1789632915120}`,
			want:   metastreamsRoute{URL: directURL, Bearer: "metaconnect_x", Direct: true},
		},
		{
			name:   "no direct route",
			status: http.StatusNotFound,
			want:   metastreamsRoute{URL: metastreamsProxiedURL, Bearer: "key"},
		},
		{name: "unauthorized", status: http.StatusUnauthorized, wantErr: true, unauthorized: true},
		{name: "server error", status: http.StatusBadGateway, wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			connect := func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.Header.Get("Authorization") != "Bearer key" {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}
			srv := httptest.NewServer(http.HandlerFunc(connect))
			t.Cleanup(srv.Close)

			got, err := metastreamsResolveRoute(srv.URL, "key")

			if (err != nil) != tc.wantErr {
				t.Fatalf("err = %v, wantErr %v", err, tc.wantErr)
			}
			if errors.Is(err, errMetastreamsUnauthorized) != tc.unauthorized {
				t.Errorf("err = %v, unauthorized %v", err, tc.unauthorized)
			}
			if got != tc.want {
				t.Errorf("route = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestMetastreamsDial_Unauthorized(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	t.Cleanup(srv.Close)
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")
	cases := []struct {
		name         string
		direct       bool
		unauthorized bool
	}{
		{name: "direct token", direct: true, unauthorized: false},
		{name: "proxied key", direct: false, unauthorized: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := metastreamsDial(metastreamsRoute{URL: wsURL, Bearer: "b", Direct: tc.direct})

			if err == nil {
				t.Fatal("dial succeeded against a 401")
			}
			if errors.Is(err, errMetastreamsUnauthorized) != tc.unauthorized {
				t.Errorf("err = %v, unauthorized %v", err, tc.unauthorized)
			}
		})
	}
}
