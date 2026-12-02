package main

import (
	"encoding/hex"
	"errors"
	"log"
	"strings"
	"sync"
	"time"
)

const (
	hlLeverageReadWindow   = 30 * time.Minute
	hlLeverageReadsPerTick = 5
	hlLeverageCacheTTL     = time.Hour
	hlAddressLen           = 42
)

var errNoLeverage = errors.New("activeAssetData carried no leverage")

type hlLiquidatedAccount struct {
	event   int
	address string
}

type hlLeverageRead struct {
	value float64
	at    time.Time
}

type hlLeverageCache struct {
	mu    sync.Mutex
	reads map[string]hlLeverageRead
}

func (c *hlLeverageCache) get(key string, now time.Time) (float64, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	r, ok := c.reads[key]
	if !ok || now.Sub(r.at) > hlLeverageCacheTTL {
		return 0, false
	}
	return r.value, true
}

func (c *hlLeverageCache) put(key string, value float64, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.reads == nil {
		c.reads = make(map[string]hlLeverageRead)
	}
	for k, r := range c.reads {
		if now.Sub(r.at) > hlLeverageCacheTTL {
			delete(c.reads, k)
		}
	}
	c.reads[key] = hlLeverageRead{value: value, at: now}
}

type hlActiveAssetData struct {
	Leverage struct {
		Value float64 `json:"value"`
	} `json:"leverage"`
}

func hlAccountAddress(raw string) (string, bool) {
	a := strings.ToLower(raw)
	if len(a) != hlAddressLen || !strings.HasPrefix(a, "0x") {
		return "", false
	}
	if _, err := hex.DecodeString(a[2:]); err != nil {
		return "", false
	}
	return a, true
}

func (h *Hyperliquid) fetchLeverage(address, coin string) (float64, error) {
	payload := map[string]any{"type": "activeAssetData", "user": address, "coin": coin}
	var resp hlActiveAssetData
	if err := postJSON(doRawOnce, h.infoURL, payload, &resp); err != nil {
		return 0, err
	}
	if resp.Leverage.Value <= 0 {
		return 0, errNoLeverage
	}
	return resp.Leverage.Value, nil
}

func (h *Hyperliquid) withLeverage(
	coin string,
	events []LiqEvent,
	accounts []hlLiquidatedAccount,
) []LiqEvent {
	if len(accounts) == 0 {
		return events
	}
	now := h.now()
	h.offered.Prune(now.Add(-hlLeverageReadWindow).UnixMilli())
	out := append([]LiqEvent(nil), events...)
	budget := hlLeverageReadsPerTick
	for _, a := range accounts {
		ev := &out[a.event]
		if now.Sub(time.UnixMilli(ev.TimestampMs)) > hlLeverageReadWindow {
			continue
		}
		if !h.offered.Add(ev.Key, ev.TimestampMs) {
			continue
		}
		key := a.address + "/" + coin
		lev, ok := h.leverages.get(key, now)
		if !ok {
			if budget == 0 {
				continue
			}
			budget--
			v, err := h.fetchLeverage(a.address, coin)
			if err != nil {
				recordFetchError("hyperliquid", coin, "leverage")
				log.Printf("[hyperliquid/%s] leverage reads stopped for the tick: %v", coin, err)
				budget = 0
				continue
			}
			h.leverages.put(key, v, now)
			lev = v
		}
		ev.Leverage = lev
	}
	return out
}
