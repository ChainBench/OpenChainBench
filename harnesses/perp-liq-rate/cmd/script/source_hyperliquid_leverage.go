package main

import (
	"log"
	"sync"
	"time"
)

const (
	hlLeverageMaxAge       = 30 * time.Minute
	hlLeverageReadsPerTick = 10
	hlLeverageCacheTTL     = time.Hour
)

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
		Type  string  `json:"type"`
		Value float64 `json:"value"`
	} `json:"leverage"`
}

func (h *Hyperliquid) clock() time.Time {
	if h.now == nil {
		return time.Now()
	}
	return h.now()
}

func (h *Hyperliquid) fetchLeverage(address, coin string) (float64, error) {
	payload := map[string]any{"type": "activeAssetData", "user": address, "coin": coin}
	var resp hlActiveAssetData
	if err := httpPostJSON(h.infoURL, payload, &resp); err != nil {
		return 0, err
	}
	return resp.Leverage.Value, nil
}

func (h *Hyperliquid) withLeverage(
	coin string,
	events []LiqEvent,
	accounts []hlLiquidatedAccount,
) []LiqEvent {
	now := h.clock()
	out := append([]LiqEvent(nil), events...)
	reads := 0
	for _, a := range accounts {
		if now.Sub(time.UnixMilli(out[a.event].TimestampMs)) > hlLeverageMaxAge {
			continue
		}
		key := a.address + "/" + coin
		lev, ok := h.leverages.get(key, now)
		if !ok {
			if reads >= hlLeverageReadsPerTick {
				continue
			}
			reads++
			v, err := h.fetchLeverage(a.address, coin)
			if err != nil {
				log.Printf("[hyperliquid/%s] leverage reads stopped after %d: %v",
					coin, reads-1, err)
				reads = hlLeverageReadsPerTick
				continue
			}
			h.leverages.put(key, v, now)
			lev = v
		}
		out[a.event].Leverage = lev
	}
	return out
}
