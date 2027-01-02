package main

import (
	"fmt"
	"net/http"
	"strconv"
	"time"
)

// Nano (XNO) native-transfer fee sampler.
//
// Nano has no transaction fee: a send block moves the full amount, and the
// protocol has no field in which a fee could be paid. What keeps the ledger
// from being spammed is a small proof of work attached to each block, computed
// by the sender's wallet (or a work server), and priority under load is set by
// the account's balance and time since its last transaction, not by a bid. So
// the fee a wallet user pays for a plain transfer is 0 raw, a single tier.
//
// The fetcher still talks to the network every sample: it reads block_count
// from a node and only reports the fee while the node answers with a cemented
// (confirmed) count, so tx_fee_health{chain="nano"} says whether the network
// can be reached, as it does for every other chain on the board.
//
// 1 XNO = 10^30 raw — main.go KindNano scales accordingly.

type nanoFetcher struct {
	http *http.Client
}

func init() {
	registerFetcher(KindNano, &nanoFetcher{http: &http.Client{Timeout: 10 * time.Second}})
}

type nanoBlockCountResp struct {
	Cemented string `json:"cemented"`
	Error    string `json:"error"`
}

// nanoCemented returns the node's cemented block count, refusing an error
// answer or a count that is missing or zero (a node that has not synced).
func nanoCemented(r nanoBlockCountResp) (uint64, error) {
	if r.Error != "" {
		return 0, fmt.Errorf("nano block_count: %s", r.Error)
	}
	n, err := strconv.ParseUint(r.Cemented, 10, 64)
	if err != nil || n == 0 {
		return 0, fmt.Errorf("nano block_count: bad cemented %q", r.Cemented)
	}
	return n, nil
}

func (f *nanoFetcher) Sample(ch ChainConfig) ([]FeeSample, error) {
	var r nanoBlockCountResp
	if err := postJSON(f.http, ch.RPCURL, map[string]string{"action": "block_count"}, &r); err != nil {
		return nil, fmt.Errorf("nano block_count: %w", err)
	}
	if _, err := nanoCemented(r); err != nil {
		return nil, err
	}
	return []FeeSample{{
		Chain:     ch.Slug,
		Tier:      "single",
		NativeFee: 0,
	}}, nil
}
