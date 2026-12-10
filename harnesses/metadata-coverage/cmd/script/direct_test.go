package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientsIgnoreTheProxy(t *testing.T) {
	for name, c := range map[string]*http.Client{"metadata": metadataClient, "logo": logoHTTPClient} {
		tr, ok := c.Transport.(*http.Transport)
		if !ok {
			t.Errorf("%s client uses the default transport, which reads HTTP_PROXY", name)
			continue
		}
		if tr.Proxy != nil {
			t.Errorf("%s client has a proxy", name)
		}
	}
	if directWSDialer().Proxy != nil {
		t.Error("Pulse dialer has a proxy")
	}
}

func TestLogoProbeRefusesPrivateAddresses(t *testing.T) {
	hit := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hit = true
		w.Header().Set("Content-Type", "image/png")
	}))
	defer srv.Close()
	if probeLogo(srv.URL) || hit {
		t.Error("the logo probe reached a loopback server")
	}
	for addr, public := range map[string]bool{
		"127.0.0.1:80": false, "10.0.0.5:80": false, "172.18.0.4:2112": false, "192.168.1.1:80": false,
		"169.254.169.254:80": false, "100.64.0.1:80": false, "0.0.0.0:80": false,
		"[::1]:80": false, "[fd00::1]:80": false, "[fe80::1]:80": false, "[::ffff:10.0.0.5]:80": false,
		"1.1.1.1:443": true, "[2606:4700::1111]:443": true,
	} {
		if err := refusePrivateAddr("tcp", addr, nil); (err == nil) != public {
			t.Errorf("%s: err = %v, want public = %v", addr, err, public)
		}
	}
}
