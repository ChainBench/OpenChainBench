package main

import (
	"context"
	"encoding/json"
	"log"
	"time"

	"github.com/gorilla/websocket"
)

// pumpapiFeed is the PumpAPI launch adapter.
//
// Protocol (https://pumpapi.io/stream):
//   - wss://stream.pumpapi.io/, keyless, one socket per IP
//   - no subscribe message: the socket is a firehose of every pump.fun,
//     Raydium and Meteora event; the client filters to action "create" on
//     pool "pump"
//   - events carry mint, signature, block (slot), txIndex and a timestamp
//     in milliseconds. The timestamp is the provider's and is never read:
//     every feed is scored on the harness clock from the instant the bytes
//     land.
//
// The docs name no commitment level, so the row is labelled
// commitment=undocumented; the commitment sampler validates what the feed
// actually delivers by reading each signature's status back from the RPC.
type pumpapiFeed struct{}

func (p *pumpapiFeed) spec() feedSpec {
	return feedSpec{
		key:      feedKey{provider: "pumpapi", commitment: "undocumented"},
		dial:     defaultDialer("wss://stream.pumpapi.io/"),
		protocol: p.protocol,
	}
}

// pumpapiMsg is one firehose event. Only the fields that decide whether
// the event is a pump.fun launch are decoded.
type pumpapiMsg struct {
	Action    string `json:"action"`
	Pool      string `json:"pool"`
	Mint      string `json:"mint"`
	Signature string `json:"signature"`
}

func (p *pumpapiFeed) protocol(ctx context.Context, conn *websocket.Conn, onLaunch func(string, time.Time, bool, string)) error {
	// Same liveness pattern as PumpPortal: ping every 60s and extend the
	// read deadline on every pong. The firehose is rarely quiet, but a
	// zombie socket must still die; a pong is a control frame that does
	// not return from ReadMessage, so it resets the deadline explicitly.
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(5 * time.Minute))
	})
	pingDone := make(chan struct{})
	defer close(pingDone)
	go func() {
		t := time.NewTicker(60 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-t.C:
				_ = conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(10*time.Second))
			case <-pingDone:
				return
			case <-ctx.Done():
				return
			}
		}
	}()
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Minute))
		// Stamp the arrival the moment the bytes land, before any
		// decoding, like every feed: decode time is scored too.
		_, data, err := conn.ReadMessage()
		at := time.Now()
		if err != nil {
			if ctx.Err() == nil {
				log.Printf("pumpapi: read: %v", err)
			}
			return err
		}
		var m pumpapiMsg
		if err := json.Unmarshal(data, &m); err != nil {
			// One undecodable frame must not drop a healthy socket; the
			// counter makes a protocol drift visible instead.
			log.Printf("pumpapi: decode: %v", err)
			decodeErrors.WithLabelValues("pumpapi", "undocumented").Inc()
			continue
		}
		if m.Action == "create" && m.Pool == "pump" && m.Mint != "" {
			onLaunch(m.Mint, at, false, m.Signature)
		}
	}
}
