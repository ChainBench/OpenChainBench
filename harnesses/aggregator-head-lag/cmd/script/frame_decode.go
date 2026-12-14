package main

import "encoding/json"

const (
	frameDecode   = "frame_decode"
	unknownChain  = "unknown"
	feedReadLimit = 16 << 20
)

func decodeFeedFrame(raw []byte, v any, aggregator, chain, region string) bool {
	if err := json.Unmarshal(raw, v); err != nil {
		RecordHeadLagError(aggregator, chain, frameDecode, region)
		return false
	}
	return true
}
