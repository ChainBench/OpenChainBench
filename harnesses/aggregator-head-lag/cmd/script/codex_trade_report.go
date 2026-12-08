package main

import (
	"encoding/json"
	"time"
)

type codexReportEvent struct {
	TransactionHash    string    `json:"transactionHash"`
	EventType          string    `json:"eventType"`
	EventDisplayType   string    `json:"eventDisplayType"`
	Maker              string    `json:"maker"`
	Token0SwapValueUSD flexFloat `json:"token0SwapValueUsd"`
	Token1SwapValueUSD flexFloat `json:"token1SwapValueUsd"`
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
	prices := []float64{float64(e.Data.PriceUSD), float64(e.Token0SwapValueUSD), float64(e.Token1SwapValueUSD)}
	return newTradeReport(prices, float64(e.Data.PriceUSDTotal), e.Maker, "", e.EventDisplayType)
}

func codexHandleReports(config *Config, payload map[string]interface{}, receiveTime time.Time) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	var p codexReportPayload
	if json.Unmarshal(raw, &p) != nil || p.Data.OnEventsCreated == nil {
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
