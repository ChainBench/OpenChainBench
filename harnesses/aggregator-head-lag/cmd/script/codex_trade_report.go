package main

import (
	"encoding/json"
	"fmt"
	"log"
	"time"
)

const (
	codexRaceEventFields   = "blockNumber timestamp transactionHash eventType"
	codexReportEventFields = "transactionHash eventType eventDisplayType maker exchangeName" +
		" token0SwapValueUsd token1SwapValueUsd" +
		" data { ... on SwapEventData { priceUsd priceUsdTotal } }"
	codexReportSubPrefix = "report_"
)

func codexReportSubID(poolIndex int) string {
	return fmt.Sprintf("%s%d", codexReportSubPrefix, poolIndex)
}

func codexReportChains(pools []HeadLagPool) map[string]string {
	chains := make(map[string]string, len(pools))
	for i, p := range pools {
		chains[codexReportSubID(i)] = p.ChainName
	}
	return chains
}

func codexPoolSubscription(id string, pool HeadLagPool, endpoint, eventFields string) map[string]interface{} {
	// Solana, Base, BNB and (on the edge node) Robinhood:
	// commitmentLevel Processed. On Solana that is the pre-confirmation
	// stage (it replaced onUnconfirmedEventsCreated, deprecated by Codex
	// on 2026-04-20); on Base it is the flashblock preconfirmation, the
	// same stage the Base reference clock reads. Verified delivering
	// with an API key on both endpoints 2026-10-20, Base on the iad
	// edge node 2026-10-22, Robinhood there 2026-10-27 and BNB there and
	// on graph.codex.io 2026-11-10.
	// Do not assume other EVM networks support this level.
	if codexProcessed(pool.ChainName, endpoint) {
		return map[string]interface{}{
			"type": "subscribe",
			"id":   id,
			"payload": map[string]interface{}{
				"query": `subscription OnPoolEvents($id: String!, $cl: [EventCommitmentLevel!]) {
					onEventsCreated(id: $id, commitmentLevel: $cl) {
						address
						networkId
						events { ` + eventFields + ` }
					}
				}`,
				"variables": map[string]interface{}{
					"id": fmt.Sprintf("%s:%d", pool.Address, pool.NetworkID),
					"cl": []string{"Processed"},
				},
			},
		}
	}
	return map[string]interface{}{
		"type": "subscribe",
		"id":   id,
		"payload": map[string]interface{}{
			"query": `subscription OnPoolEvents($address: String!, $networkId: Int!) {
				onEventsCreated(address: $address, networkId: $networkId) {
					address
					networkId
					events { ` + eventFields + ` }
				}
			}`,
			"variables": map[string]interface{}{
				"address":   pool.Address,
				"networkId": pool.NetworkID,
			},
		},
	}
}

type codexSubscriptionEnded struct {
	id     string
	reason string
}

func (e codexSubscriptionEnded) Error() string {
	return fmt.Sprintf("subscription %q terminated by server (%s)", e.id, e.reason)
}

type codexReportEvent struct {
	TransactionHash    string     `json:"transactionHash"`
	EventType          string     `json:"eventType"`
	EventDisplayType   flexString `json:"eventDisplayType"`
	Maker              flexString `json:"maker"`
	ExchangeName       flexString `json:"exchangeName"`
	Token0SwapValueUSD flexFloat  `json:"token0SwapValueUsd"`
	Token1SwapValueUSD flexFloat  `json:"token1SwapValueUsd"`
	Data               struct {
		PriceUSD      flexFloat `json:"priceUsd"`
		PriceUSDTotal flexFloat `json:"priceUsdTotal"`
	} `json:"data"`
}

type codexReportPayload struct {
	Data struct {
		OnEventsCreated *struct {
			NetworkID int                `json:"networkId"`
			Events    []codexReportEvent `json:"events"`
		} `json:"onEventsCreated"`
	} `json:"data"`
}

func (e codexReportEvent) report() tradeReport {
	prices := []flexFloat{e.Data.PriceUSD, e.Token0SwapValueUSD, e.Token1SwapValueUSD}
	return newTradeReport(prices, e.Data.PriceUSDTotal, e.Maker, e.ExchangeName, e.EventDisplayType)
}

func codexHandleReportMessage(config *Config, tag, chain string, m CodexWSMessage, receiveTime time.Time) {
	if m.Type == "complete" || m.Type == "error" {
		log.Printf("%s report subscription %q ended by server (type=%s), trade reports paused until the next reconnect", tag, m.ID, m.Type)
		return
	}
	if reason, dead := codexNextError(m); dead {
		log.Printf("%s report subscription %q ended by server (next with errors: %s), trade reports paused until the next reconnect", tag, m.ID, reason)
		return
	}
	if m.Type == "next" && m.Payload != nil {
		codexHandleReports(config, chain, m.Payload, receiveTime)
	}
}

func codexHandleReports(config *Config, chain string, payload map[string]interface{}, receiveTime time.Time) {
	raw, err := json.Marshal(payload)
	var p codexReportPayload
	if err != nil || json.Unmarshal(raw, &p) != nil || p.Data.OnEventsCreated == nil {
		RecordHeadLagError("codex", chain, "report_decode", config.MonitorRegion)
		return
	}
	chainName := getChainNameFromNetworkID(p.Data.OnEventsCreated.NetworkID)
	for _, e := range p.Data.OnEventsCreated.Events {
		if e.EventType != "Swap" || e.TransactionHash == "" {
			continue
		}
		race.report("codex", chainName, config.MonitorRegion, e.TransactionHash, receiveTime, e.report())
	}
}
