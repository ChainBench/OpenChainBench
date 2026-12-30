package main

import (
	"net/http"
	"testing"
)

func TestPinClientIgnoresEnvProxyForDirectVenues(t *testing.T) {
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:9")
	c := pinClientFor(&Venue{Slug: "polymarket"})
	tr, ok := c.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("pin client transport is %T, want *http.Transport", c.Transport)
	}
	if tr.Proxy != nil {
		t.Fatal("a venue without UseProxy must dial directly, not through HTTP(S)_PROXY")
	}
}
