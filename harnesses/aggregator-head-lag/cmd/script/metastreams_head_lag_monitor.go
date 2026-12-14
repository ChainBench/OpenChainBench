package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// ============================================================================
// Metastreams head lag monitor
// ============================================================================
//
// Metastreams' trade channels take a `pools` filter, so unlike OKX and
// Birdeye the subscription is scoped to the bench pool itself and everything
// that arrives should be a bench trade. It is not in tokenScopedAggregators.
//
// One socket, one subscription per chain: the documented stream limits are
// per key (20 subscriptions), and one connection carrying three is how their
// own quickstart is written. The key buys a token from the connect call, behind
// Cloudflare; the token opens the socket on the direct stream, past it. A 404
// there means no direct route, and the key opens the proxied stream instead.
//
// Three of the four bench chains. Metastreams does not index Base (its chains
// are solana, bsc, robinhood and elysium), and all three it does are
// raceChains, so the headline is our own receive time against the first
// feed. Its spot.trades `timestamp` is the block time in whole SECONDS (every
// frame measured on 2026-11-17 ends in 000), so providerLag is computed for
// completeness and must never become a headline.
//
// Never through our proxy (proxy.go), connect call included, like every other
// WebSocket in this bench: the proxy is for the scraping paths, and a proxy hop
// on one feed only would be a handicap no other feed carries.
const (
	metastreamsConnectURL  = "https://api.metastreams.io/v1/stream/connect"
	metastreamsProxiedURL  = "wss://api.metastreams.io/v1/stream"
	metastreamsReadTimeout = 90 * time.Second
	// The quietest bench pool (Solana SOL/USDC Raydium) runs at about 12
	// transactions a minute. A gap this long is a dead subscription.
	metastreamsFlowTimeout  = 10 * time.Minute
	metastreamsUnauthGiveUp = 3
)

var errMetastreamsUnauthorized = errors.New("401 from api.metastreams.io: key missing, wrong or revoked; retrying cannot fix it")

// metastreamsChains maps our chain label to their chain slug and the bench
// pool. Pool addresses are the headLagPools ones; the test pins that.
var metastreamsChains = []struct {
	ChainName string // metrics label, must match headLagPools
	Slug      string // Metastreams chain slug
	Pool      string
	Channel   string
}{
	{ChainName: "solana", Slug: "solana", Pool: "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm", Channel: "spot.fastSwaps"},
	// "bsc", not "bnb", on their side.
	{ChainName: "bnb", Slug: "bsc", Pool: "0x172fcd41e0913e95784454622d1c3724f546f849", Channel: "spot.fastSwaps"},
	{ChainName: "robinhood", Slug: "robinhood", Pool: "0x69bfaf19c9f377bb306a89aed9f6b07e2c1a8d9a", Channel: "spot.fastSwaps"},
}

type metastreamsTrade struct {
	Chain           string          `json:"chain"`
	TransactionHash string          `json:"transactionHash"`
	Timestamp       int64           `json:"timestamp"` // spot.trades: ms, block time rounded to the second
	TxHash          string          `json:"txHash"`    // spot.fastSwaps' name for transactionHash
	Removed         bool            `json:"removed"`   // spot.fastSwaps re-sends a reorged-out swap with this set
	Dex             flexString      `json:"dex"`
	Sender          flexString      `json:"sender"`
	Trade           json.RawMessage `json:"trade"`
}

type metastreamsTradeFields struct {
	Side        flexString       `json:"side"`
	Price       metastreamsPrice `json:"price"`
	Token0Price metastreamsPrice `json:"token0Price"`
	Token1Price metastreamsPrice `json:"token1Price"`
	Value       metastreamsPrice `json:"value"`
}

type metastreamsPrice struct {
	USD flexFloat `json:"usd"`
}

func (t metastreamsTrade) report() tradeReport {
	if len(t.Trade) == 0 {
		return newTradeReport(nil, 0, t.Sender, t.Dex, flexString{})
	}
	var f metastreamsTradeFields
	if json.Unmarshal(t.Trade, &f) != nil {
		return tradeReport{undecodable: true}
	}
	prices := []flexFloat{f.Price.USD, f.Token0Price.USD, f.Token1Price.USD}
	return newTradeReport(prices, f.Value.USD, t.Sender, t.Dex, f.Side)
}

type metastreamsFrame struct {
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

func metastreamsFrameTrade(raw []byte, region string) (string, metastreamsTrade, bool) {
	var f metastreamsFrame
	if !decodeFeedFrame(raw, &f, "metastreams", unknownChain, region) {
		return "", metastreamsTrade{}, false
	}
	if f.Type != "update" {
		return f.Type, metastreamsTrade{}, false
	}
	var t metastreamsTrade
	if !decodeFeedFrame(f.Data, &t, "metastreams", unknownChain, region) {
		return f.Type, metastreamsTrade{}, false
	}
	return f.Type, t, true
}

func runMetastreamsHeadLagMonitor(config *Config, stopChan <-chan struct{}, wg *sync.WaitGroup) {
	defer wg.Done()
	if config.MetastreamsAPIKey == "" {
		fmt.Println("[HEAD-LAG][METASTREAMS] METASTREAMS_API_KEY not set, monitor disabled")
		return
	}
	fmt.Printf("[HEAD-LAG][METASTREAMS] Starting WebSocket monitor for %d chains...\n", len(metastreamsChains))

	const baseDelay = 5 * time.Second
	const maxDelay = 60 * time.Second
	delay := baseDelay
	unauth := 0
	for {
		select {
		case <-stopChan:
			return
		default:
		}
		err := metastreamsConnectAndStream(config, stopChan)
		RecordWSConnected("metastreams", config.MonitorRegion, false)
		select {
		case <-stopChan:
			return
		default:
		}
		if errors.Is(err, errMetastreamsUnauthorized) {
			unauth++
			for _, c := range metastreamsChains {
				RecordHeadLagError("metastreams", c.ChainName, "unauthorized", config.MonitorRegion)
			}
			if unauth >= metastreamsUnauthGiveUp {
				log.Printf("[HEAD-LAG][METASTREAMS] %d consecutive 401s, disabling. %v", unauth, err)
				return
			}
		} else if err != nil {
			unauth = 0
			RecordWSReconnect("metastreams", config.MonitorRegion)
			for _, c := range metastreamsChains {
				RecordHeadLagError("metastreams", c.ChainName, "disconnect", config.MonitorRegion)
			}
			log.Printf("[HEAD-LAG][METASTREAMS] stream ended: %v, reconnect in %v", err, delay)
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

type metastreamsRoute struct {
	URL    string
	Bearer string
	Direct bool
}

func metastreamsResolveRoute(connectURL, key string) (metastreamsRoute, error) {
	req, err := http.NewRequest(http.MethodPost, connectURL, nil)
	if err != nil {
		return metastreamsRoute{}, fmt.Errorf("connect: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+key)
	resp, err := directHTTPClient.Do(req)
	if err != nil {
		return metastreamsRoute{}, fmt.Errorf("connect: %w", err)
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusCreated:
	case http.StatusNotFound:
		return metastreamsRoute{URL: metastreamsProxiedURL, Bearer: key}, nil
	case http.StatusUnauthorized:
		return metastreamsRoute{}, errMetastreamsUnauthorized
	default:
		return metastreamsRoute{}, fmt.Errorf("connect: HTTP %d", resp.StatusCode)
	}
	var c struct{ URL, Token string }
	if err := json.NewDecoder(resp.Body).Decode(&c); err != nil {
		return metastreamsRoute{}, fmt.Errorf("connect: %w", err)
	}
	return metastreamsRoute{URL: c.URL, Bearer: c.Token, Direct: true}, nil
}

func metastreamsDial(route metastreamsRoute) (*websocket.Conn, error) {
	dialer := websocket.Dialer{HandshakeTimeout: 20 * time.Second}
	h := http.Header{}
	h.Set("Authorization", "Bearer "+route.Bearer)
	conn, resp, err := dialer.Dial(route.URL, h)
	if err == nil {
		conn.SetReadLimit(feedReadLimit)
		return conn, nil
	}
	if resp != nil && resp.StatusCode == http.StatusUnauthorized && !route.Direct {
		return nil, errMetastreamsUnauthorized
	}
	if resp != nil {
		return nil, fmt.Errorf("dial %s: HTTP %d: %w", route.URL, resp.StatusCode, err)
	}
	return nil, fmt.Errorf("dial %s: %w", route.URL, err)
}

func metastreamsConnectAndStream(config *Config, stopChan <-chan struct{}) error {
	route, err := metastreamsResolveRoute(metastreamsConnectURL, config.MetastreamsAPIKey)
	if err != nil {
		return err
	}
	if !route.Direct {
		log.Printf("[HEAD-LAG][METASTREAMS] no direct route (connect 404), dialling %s",
			route.URL)
	}
	conn, err := metastreamsDial(route)
	if err != nil {
		return err
	}
	defer conn.Close()

	for _, c := range metastreamsChains {
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if err := conn.WriteJSON(map[string]any{
			"action":  "subscribe",
			"channel": c.Channel,
			"filters": map[string]any{"chains": []string{c.Slug}, "pools": []string{c.Pool}},
			"id":      c.ChainName,
		}); err != nil {
			return fmt.Errorf("subscribe %s: %w", c.ChainName, err)
		}
	}

	slugToChain := map[string]string{}
	for _, c := range metastreamsChains {
		slugToChain[c.Slug] = c.ChainName
	}

	done := make(chan struct{})
	defer close(done)
	var lastMu sync.Mutex
	lastTrade := map[string]time.Time{}
	start := time.Now()
	for _, c := range metastreamsChains {
		lastTrade[c.ChainName] = start
	}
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
				var stalled []string
				for chain, at := range lastTrade {
					if time.Since(at) > metastreamsFlowTimeout {
						stalled = append(stalled, chain)
					}
				}
				lastMu.Unlock()
				if len(stalled) > 0 {
					log.Printf("[HEAD-LAG][METASTREAMS] no trade in %v on %v, forcing redial",
						metastreamsFlowTimeout, stalled)
					for _, chain := range stalled {
						RecordHeadLagError("metastreams", chain, "flow_stall", config.MonitorRegion)
						DeleteHeadLagSeries("metastreams", chain, config.MonitorRegion)
					}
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
		_ = conn.SetReadDeadline(time.Now().Add(metastreamsReadTimeout))
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return fmt.Errorf("read: %w", err)
		}
		receiveTime := time.Now()

		frameType, trade, ok := metastreamsFrameTrade(raw, config.MonitorRegion)
		if frameType == "error" {
			log.Printf("[HEAD-LAG][METASTREAMS] error frame: %s", strings.TrimSpace(string(raw)))
		}
		if !ok {
			continue
		}
		chain, ok := slugToChain[trade.Chain]
		if !ok {
			continue
		}
		if !framesSeen {
			framesSeen = true
			RecordWSConnected("metastreams", config.MonitorRegion, true)
			fmt.Println("[HEAD-LAG][METASTREAMS] pushing trades")
		}
		lastMu.Lock()
		lastTrade[chain] = receiveTime
		lastMu.Unlock()
		metastreamsHandleTrade(config, chain, trade, receiveTime)
	}
}

func metastreamsHandleTrade(config *Config, chain string, t metastreamsTrade, receiveTime time.Time) {
	hash := cmp.Or(strings.TrimSpace(t.TransactionHash), strings.TrimSpace(t.TxHash))
	if hash == "" || t.Removed {
		return
	}
	// EVM hashes are compared lowercase across feeds; Solana signatures are
	// base58 and case-sensitive.
	if chain != "solana" {
		hash = strings.ToLower(hash)
	}
	providerLag := 0.0
	if t.Timestamp > 1e12 {
		providerLag = receiveTime.Sub(time.UnixMilli(t.Timestamp)).Seconds()
	}
	emitHeadLag("metastreams", chain, config.MonitorRegion, hash, receiveTime, 0, providerLag)
	race.report("metastreams", chain, config.MonitorRegion, hash, receiveTime, t.report())
}
