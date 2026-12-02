package main

import (
	"fmt"
	"log"
	"net/url"
	"strconv"
	"time"
)

const (
	ironflowBaseURL   = "https://api.ironflow.sh"
	ironflowMaxPages  = 20
	ironflowPageLimit = 1000
)

type ironflowLiquidation struct {
	Market      string `json:"market"`
	Address     string `json:"address"`
	Timestamp   int64  `json:"timestamp"`
	BlockNumber int64  `json:"block_number"`
	Sequence    int64  `json:"sequence"`
	Price       string `json:"price"`
	Size        string `json:"size"`
}

type ironflowPage struct {
	Data       []ironflowLiquidation `json:"data"`
	Pagination struct {
		NextCursor *string `json:"next_cursor"`
		HasMore    bool    `json:"has_more"`
	} `json:"pagination"`
}

func (l ironflowLiquidation) event() (LiqEvent, error) {
	px, err := parseF(l.Price)
	if err != nil {
		return LiqEvent{}, fmt.Errorf("price: %w", err)
	}
	sz, err := parseF(l.Size)
	if err != nil {
		return LiqEvent{}, fmt.Errorf("size: %w", err)
	}
	return LiqEvent{
		Key:         fmt.Sprintf("ifl:%s:%d:%d", l.Market, l.BlockNumber, l.Sequence),
		NotionalUSD: px * sz,
		TimestampMs: l.Timestamp,
	}, nil
}

func (h *Hyperliquid) ironflowPageURL(market string, sinceMs int64, cursor string) string {
	q := url.Values{
		"market": {market},
		"from":   {strconv.FormatInt(sinceMs, 10)},
		"order":  {"desc"},
		"limit":  {strconv.Itoa(ironflowPageLimit)},
	}
	if cursor != "" {
		q.Set("cursor", cursor)
	}
	return h.ironflowBaseURL + "/v1/liquidations?" + q.Encode()
}

type ironflowRead struct {
	coin, market    string
	fromMs, nowMs   int64
	events          []LiqEvent
	accounts        []hlLiquidatedAccount
	oldestReadMs    int64
	newestSkippedMs int64
}

func (r *ironflowRead) skippedRowMs(ts int64) int64 {
	if ts < r.fromMs || ts > r.nowMs {
		return r.nowMs
	}
	return ts
}

func (r *ironflowRead) add(rows []ironflowLiquidation) {
	for _, l := range rows {
		if l.Market != r.market {
			continue
		}
		if r.oldestReadMs == 0 || l.Timestamp < r.oldestReadMs {
			r.oldestReadMs = l.Timestamp
		}
		ev, err := l.event()
		if err != nil {
			recordFetchError("hyperliquid", r.coin, "parse")
			log.Printf("[hyperliquid/%s] ironflow row %d/%d skipped: %v",
				r.coin, l.BlockNumber, l.Sequence, err)
			r.newestSkippedMs = max(r.newestSkippedMs, r.skippedRowMs(l.Timestamp))
			continue
		}
		if addr, ok := hlAccountAddress(l.Address); ok {
			r.accounts = append(r.accounts, hlLiquidatedAccount{
				event:   len(r.events),
				address: addr,
			})
		}
		r.events = append(r.events, ev)
	}
}

func (h *Hyperliquid) fetchIronflowLiquidations(coin string, sinceMs int64) ([]LiqEvent, error) {
	read := &ironflowRead{coin: coin, market: coin + "-PERP",
		fromMs: sinceMs, nowMs: time.Now().UnixMilli()}
	complete := false
	cursor := ""
	for range ironflowMaxPages {
		var resp ironflowPage
		u := h.ironflowPageURL(read.market, sinceMs, cursor)
		err := httpGetJSONKey(u, "Authorization", "Bearer "+h.ironflowAPIKey, &resp)
		if err != nil {
			return nil, fmt.Errorf("hyperliquid ironflow: %w", err)
		}
		read.add(resp.Data)
		if !resp.Pagination.HasMore {
			complete = true
			break
		}
		next := resp.Pagination.NextCursor
		if next == nil || *next == "" {
			break
		}
		cursor = *next
	}
	events := h.withLeverage(coin, read.events, read.accounts)
	what := "hyperliquid ironflow liquidations " + read.market
	if !complete {
		return events, &partialWindowError{
			OldestReadMs: read.oldestReadMs,
			SkippedRowMs: read.newestSkippedMs,
			Cap:          ironflowMaxPages * ironflowPageLimit,
			What:         what,
		}
	}
	if read.newestSkippedMs > 0 {
		return events, &partialWindowError{SkippedRowMs: read.newestSkippedMs, What: what}
	}
	return events, nil
}
