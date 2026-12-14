package main

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	utls "github.com/refraction-networking/utls"
)

// ============================================================================
// Birdeye head lag monitor
// ============================================================================
//
// Birdeye's documented WebSocket needs a Premium plan ($199/month). The socket
// their own token pages hold needs no credential at all, and it is a different
// host from the documented one: multichain-socket.birdeye.so rather than
// public-api.birdeye.so. Looking for an open channel on the documented host is
// what made this look impossible for two days.
//
// Three things to know, each of which produced a wrong conclusion first:
//
//  1. The dial needs BOTH a User-Agent and a credible TLS fingerprint, and
//     each alone reads as the whole gate. Origin + User-Agent got 101 from a
//     laptop, which is how this comment used to end "no TLS fingerprinting is
//     involved"; the same code 403d from Railway until the ClientHello was
//     pinned. See birdeyeTLSDial. Both are required.
//
//  2. Frames are zlib-compressed JSON, not text and not a bespoke binary
//     format. DevTools shows them as "Binary message", which reads like
//     protobuf until you notice the 78 9c magic.
//
//  3. An ack proves nothing, as on the OKX path. Only decoded trades do, so
//     the connected gauge is not set until a TXS_DATA frame arrives.
//
// Three of the four bench chains. `blockUnixTime` is in whole SECONDS, so a
// chain whose headline reads the provider's own timestamp (anything outside
// referenceChains and raceChains) would publish that quantisation as Birdeye's
// latency. That ruled out BNB until BNB joined referenceChains, which is why
// this file shipped with two chains and now carries three: 825 trades in 45 s
// on the bench pool's WBNB leg, all with a hash.
//
// Robinhood Chain stays out, now measured rather than assumed. The route
// exists (an invented chain name 404s, /robinhood/ returns the WELLCOME
// frame), the subscription is accepted without an error, and no trade ever
// arrives: 0 in 45 s on the bench pool and on its USDG leg, while BSC on the
// same socket code delivered 825. Birdeye does not index the chain.
//
// Like OKX, the subscription is per token rather than per pool, so most of
// what arrives is off-bench and is discarded: only emissions matched to the
// reference by transaction hash are scored. See tokenScopedAggregators in
// pending_match.go for why those unmatched emissions are not counted as misses.
const (
	birdeyeWSHost = "wss://multichain-socket.birdeye.so"
	birdeyeOrigin = "https://birdeye.so"
	birdeyeUA     = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
		"AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

	// Solana pushed 152 trade frames in 40 s on the bench token, Base 27. A
	// gap this long is a dead subscription, not a quiet market.
	birdeyeFlowTimeout = 10 * time.Minute
	birdeyeReadTimeout = 90 * time.Second

	// Consecutive 403s after which this chain gives up for good. The edge
	// scores the egress IP, so an environment that is refused once will be
	// refused every time; retrying past this only hammers a third party.
	birdeyeForbiddenGiveUp = 3
)

// errBirdeyeForbidden marks the one failure that retrying cannot fix.
var errBirdeyeForbidden = errors.New(
	"403 from the edge. Not the egress IP: that was the wrong diagnosis for an " +
		"afternoon, because the VPS that 'worked' ran a binary cross-compiled " +
		"from a laptop and so carried a different TLS ClientHello. Check the " +
		"fingerprint and the User-Agent first (see birdeyeTLSDial)")

// birdeyeChains mirrors okxChains: the non-stable leg of each bench pool,
// because the feed is indexed by token and the stable leg would pull in the
// whole chain's stablecoin flow.
var birdeyeChains = []struct {
	ChainName string // metrics label, must match headLagPools
	Path      string // per-chain socket path
	Token     string
}{
	{ChainName: "solana", Path: "/solana/socket-optimize", Token: "So11111111111111111111111111111111111111112"},
	{ChainName: "base", Path: "/base/socket-optimize", Token: "0x4200000000000000000000000000000000000006"},
	// "bsc", not "bnb": /bnb/socket-optimize 404s.
	{ChainName: "bnb", Path: "/bsc/socket-optimize", Token: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c"},
}

type birdeyeTrade struct {
	TxHash        string     `json:"txHash"`
	BlockUnixTime float64    `json:"blockUnixTime"`
	Source        flexString `json:"source"`
	Side          flexString `json:"side"`
	Owner         flexString `json:"owner"`
	TokenPrice    flexFloat  `json:"tokenPrice"`
	VolumeUSD     flexFloat  `json:"volumeUSD"`
}

func (t birdeyeTrade) report() tradeReport {
	return newTradeReport([]flexFloat{t.TokenPrice}, t.VolumeUSD, t.Owner, t.Source, t.Side)
}

type birdeyeFrame struct {
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

func birdeyeFrameTrades(raw []byte, chainName, region string) []birdeyeTrade {
	var f birdeyeFrame
	if !decodeFeedFrame(raw, &f, "birdeye", chainName, region) || f.Type != "TXS_DATA" {
		return nil
	}
	var trades []birdeyeTrade
	if !decodeFeedFrame(f.Data, &trades, "birdeye", chainName, region) {
		return nil
	}
	return trades
}

// birdeyeTLSDial performs the TLS handshake with a pinned Chrome ClientHello.
//
// Cloudflare scores the fingerprint, and Go's own hello changes between
// releases. One machine, one network, one code path, changing only the
// toolchain:
//
//	Go 1.24.4 (what the Dockerfile builds)  stock TLS  0/5 connected, all 403
//	Go 1.27.1 (a laptop)                    stock TLS  5/5 connected
//	Go 1.24.4                               uTLS       5/5 connected
//
// That is also why this looked like an egress problem for an afternoon: the
// VPS that "worked" was running a binary cross-compiled from the laptop, so it
// carried 1.27's hello. The proxy this used to dial through is not needed.
//
// Bumping the Dockerfile to 1.27 would work today and break silently the next
// time Go changes its hello, with nobody connecting the two events.
func birdeyeTLSDial(ctx context.Context, network, addr string) (net.Conn, error) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	raw, err := (&net.Dialer{Timeout: 20 * time.Second}).DialContext(ctx, network, addr)
	if err != nil {
		return nil, err
	}

	spec, err := utls.UTLSIdToSpec(utls.HelloChrome_120)
	if err != nil {
		raw.Close()
		return nil, fmt.Errorf("chrome hello spec: %w", err)
	}
	// ALPN must offer http/1.1 ONLY, and Config.NextProtos does not win here:
	// the preset carries its own ALPN extension advertising h2, the server
	// selects it, and the upgrade returns an HTTP/2 SETTINGS frame that gorilla
	// reports as `malformed HTTP response "\x00\x00\x12\x04..."`. A WebSocket
	// cannot ride HTTP/2, so the extension is edited inside the spec.
	for _, ext := range spec.Extensions {
		if alpn, ok := ext.(*utls.ALPNExtension); ok {
			alpn.AlpnProtocols = []string{"http/1.1"}
		}
	}

	uc := utls.UClient(raw, &utls.Config{ServerName: host}, utls.HelloCustom)
	if err := uc.ApplyPreset(&spec); err != nil {
		raw.Close()
		return nil, fmt.Errorf("apply chrome preset: %w", err)
	}
	if err := uc.HandshakeContext(ctx); err != nil {
		raw.Close()
		return nil, fmt.Errorf("tls handshake: %w", err)
	}
	return uc, nil
}

// birdeyeHeaders is not optional. Without the User-Agent the dial is answered
// 403 by Cloudflare before the upgrade, which reads as "the socket is closed"
// rather than "you forgot a header".
func birdeyeHeaders() http.Header {
	h := http.Header{}
	h.Set("Origin", birdeyeOrigin)
	h.Set("User-Agent", birdeyeUA)
	return h
}

// birdeyeInflate returns the JSON carried by a frame. Trade frames are zlib
// (magic 78 9c); control frames such as WELLCOME and ACK arrive as plain text.
func birdeyeInflate(raw []byte) string {
	if len(raw) > 1 && raw[0] == 0x78 {
		if r, err := zlib.NewReader(bytes.NewReader(raw)); err == nil {
			defer r.Close()
			if out, err := io.ReadAll(io.LimitReader(r, 4<<20)); err == nil {
				return string(out)
			}
		}
	}
	return string(raw)
}

func runBirdeyeHeadLagMonitor(config *Config, stopChan <-chan struct{}, wg *sync.WaitGroup) {
	defer wg.Done()
	// The dial carries a pinned Chrome ClientHello rather than the Go
	// toolchain's, which Cloudflare refuses on the version this image builds.
	fmt.Println("[HEAD-LAG][BIRDEYE] dialing with a pinned Chrome TLS fingerprint (ALPN http/1.1)")
	fmt.Printf("[HEAD-LAG][BIRDEYE] Starting WebSocket monitors for %d chains...\n", len(birdeyeChains))

	var inner sync.WaitGroup
	for _, c := range birdeyeChains {
		inner.Add(1)
		go func(chain, path, token string) {
			defer inner.Done()
			birdeyeRunChain(config, chain, path, token, stopChan)
		}(c.ChainName, c.Path, c.Token)
	}
	inner.Wait()
	fmt.Println("[HEAD-LAG][BIRDEYE] All chain monitors stopped")
}

func birdeyeRunChain(config *Config, chainName, path, token string, stopChan <-chan struct{}) {
	const baseDelay = 5 * time.Second
	const maxDelay = 60 * time.Second
	delay := baseDelay
	attempt := 0
	forbidden := 0

	for {
		select {
		case <-stopChan:
			return
		default:
		}
		attempt++
		err := birdeyeConnectAndStream(config, chainName, path, token, stopChan)
		RecordWSConnected("birdeye", config.MonitorRegion, false)

		select {
		case <-stopChan:
			return
		default:
		}

		if errors.Is(err, errBirdeyeForbidden) {
			forbidden++
			RecordHeadLagError("birdeye", chainName, "forbidden", config.MonitorRegion)
			if forbidden >= birdeyeForbiddenGiveUp {
				log.Printf("[HEAD-LAG][BIRDEYE][%s] %d consecutive 403s, disabling this chain. %v",
					chainName, forbidden, err)
				return
			}
		} else if err != nil {
			forbidden = 0
			RecordWSReconnect("birdeye", config.MonitorRegion)
			RecordHeadLagError("birdeye", chainName, "disconnect", config.MonitorRegion)
			log.Printf("[HEAD-LAG][BIRDEYE][%s] attempt #%d ended: %v, reconnect in %v",
				chainName, attempt, err, delay)
		} else {
			forbidden = 0
		}

		select {
		case <-stopChan:
			return
		case <-time.After(delay):
		}
		delay *= 2
		if delay > maxDelay {
			delay = maxDelay
		}
	}
}

func birdeyeConnectAndStream(config *Config, chainName, path, token string, stopChan <-chan struct{}) error {
	// Through the proxy, like geckoterminal and both mobula paths. Dialing
	// direct is what made this 403 from Railway while the same binary got 101
	// from a laptop and from the OVH VPS: the edge scores the egress IP, and
	// HTTP_PROXY is already set on these services for exactly this reason.
	// No proxy: the refusal was never about the egress IP. See birdeyeTLSDial.
	dialer := websocket.Dialer{
		HandshakeTimeout:  20 * time.Second,
		NetDialTLSContext: birdeyeTLSDial,
	}
	conn, resp, err := dialer.Dial(birdeyeWSHost+path, birdeyeHeaders())
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusForbidden {
			// Say WHO refused. Cloudflare stamps Server and Cf-Ray; a proxy
			// rejecting an unauthorised source IP sends neither, and the two
			// are indistinguishable from the error alone.
			log.Printf("[HEAD-LAG][BIRDEYE][%s] 403 from server=%q cf-ray=%q via=%q",
				chainName, resp.Header.Get("Server"), resp.Header.Get("Cf-Ray"),
				resp.Header.Get("Via"))
			// Not a header problem: the same dial, same headers, same proxy,
			// succeeds from a laptop and from the OVH VPS. Retrying cannot help.
			return errBirdeyeForbidden
		}
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.Close()
	conn.SetReadLimit(feedReadLimit)

	var writeMu sync.Mutex
	if err := func() error {
		writeMu.Lock()
		defer writeMu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		return conn.WriteJSON(map[string]any{
			"type": "SUBSCRIBE_TXS",
			"data": map[string]any{"address": token, "filter": map[string]any{}},
		})
	}(); err != nil {
		return fmt.Errorf("subscribe %s: %w", chainName, err)
	}

	done := make(chan struct{})
	defer close(done)

	var lastMu sync.Mutex
	lastTrade := time.Now()
	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-done:
				return
			case <-stopChan:
				return
			case <-t.C:
				lastMu.Lock()
				idle := time.Since(lastTrade)
				lastMu.Unlock()
				if idle > birdeyeFlowTimeout {
					log.Printf("[HEAD-LAG][BIRDEYE][%s] no trade in %v, forcing redial",
						chainName, idle.Round(time.Second))
					RecordHeadLagError("birdeye", chainName, "flow_stall", config.MonitorRegion)
					DeleteHeadLagSeries("birdeye", chainName, config.MonitorRegion)
					_ = conn.Close()
					return
				}
			}
		}
	}()

	framesSeen := false
	for {
		select {
		case <-stopChan:
			return nil
		default:
		}

		_ = conn.SetReadDeadline(time.Now().Add(birdeyeReadTimeout))
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return fmt.Errorf("read: %w", err)
		}
		receiveTime := time.Now()

		trades := birdeyeFrameTrades([]byte(birdeyeInflate(raw)), chainName, config.MonitorRegion)
		if len(trades) == 0 {
			continue
		}

		if !framesSeen {
			framesSeen = true
			RecordWSConnected("birdeye", config.MonitorRegion, true)
			fmt.Printf("[HEAD-LAG][BIRDEYE][%s] pushing trades\n", chainName)
		}
		lastMu.Lock()
		lastTrade = receiveTime
		lastMu.Unlock()

		for _, t := range trades {
			birdeyeHandleTrade(config, chainName, t, receiveTime)
		}
	}
}

// birdeyeHandleTrade scores one pushed trade.
//
// providerLag is computed for completeness and published on neither measured
// chain: Base reads the reference clock, Solana the race. blockUnixTime is in
// whole seconds, so this figure must never become a headline.
func birdeyeHandleTrade(config *Config, chainName string, t birdeyeTrade, receiveTime time.Time) {
	hash := strings.TrimSpace(t.TxHash)
	if hash == "" {
		return
	}
	providerLag := 0.0
	if t.BlockUnixTime > 1e9 {
		providerLag = receiveTime.Sub(time.Unix(int64(t.BlockUnixTime), 0)).Seconds()
	}
	emitHeadLag("birdeye", chainName, config.MonitorRegion, hash, receiveTime, 0, providerLag)
	race.report("birdeye", chainName, config.MonitorRegion, hash, receiveTime, t.report())
}
