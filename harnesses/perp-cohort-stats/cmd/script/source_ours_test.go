package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

const oursMarketsReply = `{"code":0,"data":[
	{"sym":"XFID","under":"XAU","official":false,"pool":4775.45,"vol24h":0,"oi":100,"fundingHourly":0.01027},
	{"sym":"XFID","under":"BTC","official":false,"pool":9987.85,"vol24h":40,"oi":500,"fundingHourly":0.001},
	{"sym":"XFID","under":"ETH","official":false,"pool":1967.53,"vol24h":30,"oi":0,"fundingHourly":0},
	{"sym":"COPY","under":"BTC","official":false,"pool":12,"vol24h":5,"oi":1,"fundingHourly":0.9}]}`

func TestOursNativeSource_CountsUnderlyingsNotListings(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(oursMarketsReply))
	}))
	defer srv.Close()

	res, err := (&OursNativeSource{client: srv.Client(), url: srv.URL}).Fetch()
	if err != nil {
		t.Fatal(err)
	}

	want := map[string]float64{mActiveMarkets: 3, mVolume24h: 75, mOI: 601, mTopVol24h: 45}
	for metric, v := range want {
		if got := res.Values["ours"][metric]; got != v {
			t.Errorf("%s = %v, want %v", metric, got, v)
		}
	}
	if got := res.Funding["ours"]["BTC"].Bps24h; got < 2.39 || got > 2.41 {
		t.Errorf("BTC funding = %v bps a day, want the deepest pool's 2.4", got)
	}
}
