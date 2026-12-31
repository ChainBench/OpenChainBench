package venue

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mobula/perp-markets/internal/collect"
	"github.com/mobula/perp-markets/internal/snapshot"
)

func TestEnvelopeError(t *testing.T) {
	t.Parallel()
	okx := func(c *http.Client, u string) collect.Source { return NewOKX(c, u) }
	bitget := func(c *http.Client, u string) collect.Source { return NewBitget(c, u) }
	kucoin := func(c *http.Client, u string) collect.Source { return NewKuCoin(c, u) }
	mexc := func(c *http.Client, u string) collect.Source { return NewMEXC(c, u) }
	limited, failed := snapshot.FetchErrorCodeRateLimited, snapshot.FetchErrorCodeUpstreamStatus
	cases := []struct {
		name string
		body string
		new  func(*http.Client, string) collect.Source
		want snapshot.FetchErrorCode
	}{
		{"okx", `{"code":"50011","msg":"Too Many Requests","data":[]}`, okx, limited},
		{"okx", `{"code":"51001","msg":"Instrument ID does not exist","data":[]}`, okx, failed},
		{"bitget", `{"code":"429","msg":"Too Many Requests","data":null}`, bitget, limited},
		{"bitget", `{"code":"40034","msg":"Parameter does not exist","data":null}`, bitget, failed},
		{"kucoin", `{"code":"429000","msg":"Too Many Requests"}`, kucoin, limited},
		{"kucoin", `{"code":"400100","msg":"Parameter error"}`, kucoin, failed},
		{"mexc", `{"success":false,"code":510,"message":"too frequent"}`, mexc, limited},
		{"mexc", `{"success":false,"code":1001,"message":"Contract does not exist"}`, mexc, failed},
	}
	for _, c := range cases {
		t.Run(c.name+" "+string(c.want), func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					_, _ = w.Write([]byte(c.body))
				}),
			)
			t.Cleanup(srv.Close)
			_, err := c.new(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			var api *rejectedError
			if !errors.As(err, &fe) || fe.Code != c.want ||
				!errors.As(err, &api) || api.Venue != c.name {
				t.Fatalf("err = %v, want %s carrying the venue code", err, c.want)
			}
		})
	}
}
