package main

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
)

// Direct connections, which ignore HTTP_PROXY and HTTPS_PROXY.
//
// Those variables point at a paid rotating proxy that only the Defined
// session path needs. Go's default transport picks them up too, so Pulse,
// every provider call and the logo probes all went through it. On
// 2026-12-01 at about 12:50 UTC the proxy began answering 402 Payment
// Required and bench 004 recorded nothing until this was changed.

func directTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	return t
}

func directWSDialer() *websocket.Dialer {
	return &websocket.Dialer{HandshakeTimeout: 30 * time.Second}
}

// publicOnlyTransport is directTransport for URLs we do not choose. A logo
// URL is written by whoever launched the token, so without this check it
// could point the probe at a service on our own network. The check runs on
// the resolved address of every dial, redirects included.
func publicOnlyTransport() *http.Transport {
	t := directTransport()
	d := &net.Dialer{Timeout: 4 * time.Second, Control: refusePrivateAddr}
	t.DialContext = d.DialContext
	return t
}

// Ranges netip does not classify as private but that are not public hosts:
// "this network", carrier-grade NAT, benchmarking, reserved, and NAT64.
var nonPublicPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("64:ff9b::/96"),
}

func refusePrivateAddr(_, address string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(address)
	if err != nil {
		return err
	}
	ip := ap.Addr().Unmap()
	ok := ip.IsGlobalUnicast() && !ip.IsPrivate()
	for _, p := range nonPublicPrefixes {
		ok = ok && !p.Contains(ip)
	}
	if !ok {
		return fmt.Errorf("refusing non-public address %s", ip)
	}
	return nil
}
