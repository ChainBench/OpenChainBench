package main

import (
	"fmt"
	"net/url"
	"strconv"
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

func (h *Hyperliquid) fetchIronflowLiquidations(coin string, sinceMs int64) ([]LiqEvent, error) {
	market := coin + "-PERP"
	var events []LiqEvent
	var accounts []hlLiquidatedAccount
	var oldestReadMs int64
	cursor := ""
	for range ironflowMaxPages {
		var resp ironflowPage
		u := h.ironflowPageURL(market, sinceMs, cursor)
		err := httpGetJSONKey(u, "Authorization", "Bearer "+h.ironflowAPIKey, &resp)
		if err != nil {
			return nil, fmt.Errorf("hyperliquid ironflow: %w", err)
		}
		for _, l := range resp.Data {
			if l.Market != market {
				continue
			}
			ev, err := l.event()
			if err != nil {
				return nil, fmt.Errorf("hyperliquid ironflow %s: %w", market, err)
			}
			if addr, ok := hlAccountAddress(l.Address); ok {
				accounts = append(accounts, hlLiquidatedAccount{
					event:   len(events),
					address: addr,
				})
			}
			events = append(events, ev)
			if oldestReadMs == 0 || l.Timestamp < oldestReadMs {
				oldestReadMs = l.Timestamp
			}
		}
		if !resp.Pagination.HasMore {
			return h.withLeverage(coin, events, accounts), nil
		}
		next := resp.Pagination.NextCursor
		if next == nil || *next == "" {
			break
		}
		cursor = *next
	}
	return h.withLeverage(coin, events, accounts), &partialWindowError{
		OldestReadMs: oldestReadMs,
		Cap:          ironflowMaxPages * ironflowPageLimit,
		What:         "hyperliquid ironflow liquidations " + market,
	}
}
