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

func TestEnvelopeErrorIsUpstreamStatus(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		body string
		new  func(*http.Client, string) collect.Source
	}{
		{"okx", `{"code":"50011","msg":"Too Many Requests","data":[]}`,
			func(c *http.Client, u string) collect.Source { return NewOKX(c, u) }},
		{"bitget", `{"code":"429","msg":"Too Many Requests","data":null}`,
			func(c *http.Client, u string) collect.Source { return NewBitget(c, u) }},
		{"kucoin", `{"code":"429000","msg":"Too Many Requests"}`,
			func(c *http.Client, u string) collect.Source { return NewKuCoin(c, u) }},
		{"mexc", `{"success":false,"code":510,"message":"Requests are too frequent!"}`,
			func(c *http.Client, u string) collect.Source { return NewMEXC(c, u) }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					_, _ = w.Write([]byte(c.body))
				}),
			)
			t.Cleanup(srv.Close)
			_, err := c.new(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			var api *APIError
			if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeUpstreamStatus ||
				!errors.As(err, &api) || api.Venue != c.name {
				t.Fatalf("err = %v, want upstream_status carrying the venue code", err)
			}
		})
	}
}
