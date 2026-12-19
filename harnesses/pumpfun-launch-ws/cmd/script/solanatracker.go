package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/gorilla/websocket"
)

// solanatrackerFeed is the Solana Tracker Datastream adapter.
//
// Protocol (https://docs.solanatracker.io/datastream/websockets/latesttokens):
//   - wss://datastream.solanatracker.io/<SOLANATRACKER_KEY>, the API key in
//     the path, paid (solanatracker.io/data-api)
//   - after the socket opens, send {"type":"join","room":"latest"}; the
//     server answers {"type":"joined"} and then pushes token frames
//   - frames carry {"type":"message","room":"latest","data":{token,pools}}
//
// The latest room streams every newly indexed token on Solana, so the
// harness keeps only the ones whose first pool is a pump.fun pool:
// pools[0].market == "pumpfun". The mint is data.token.mint and the
// creation transaction is data.token.creation.created_tx, which the
// commitment sampler reads back. The room is "newly indexed tokens", so
// the arrival timing is Solana Tracker's indexer's, not the chain's; the
// docs name no commitment level, so the row is labelled
// commitment=undocumented.
type solanatrackerFeed struct{ key string }

func (s *solanatrackerFeed) spec() feedSpec {
	return feedSpec{
		key:      feedKey{provider: "solanatracker", commitment: "undocumented"},
		dial:     defaultDialer("wss://datastream.solanatracker.io/" + s.key),
		protocol: s.protocol,
	}
}

// solanaTrackerFrame is one Datastream message. Only the envelope and the
// fields that decide whether the token is a pump.fun launch are decoded.
type solanaTrackerFrame struct {
	Type string          `json:"type"`
	Data json.RawMessage `json:"data,omitempty"`
}

type solanaTrackerData struct {
	Token struct {
		Mint     string `json:"mint"`
		Creation struct {
			CreatedTx string `json:"created_tx"`
		} `json:"creation"`
	} `json:"token"`
	Pools []struct {
		Market string `json:"market"`
	} `json:"pools"`
}

// solanaTrackerLaunch reports whether a frame is a pump.fun launch and
// picks its mint and creation transaction. The room covers every launch
// pad on Solana; only a pumpfun first pool is a pump.fun launch.
func solanaTrackerLaunch(d solanaTrackerData) (mint, signature string, ok bool) {
	if len(d.Pools) == 0 || d.Pools[0].Market != "pumpfun" || d.Token.Mint == "" {
		return "", "", false
	}
	return d.Token.Mint, d.Token.Creation.CreatedTx, true
}

func (s *solanatrackerFeed) protocol(ctx context.Context, conn *websocket.Conn, onLaunch func(string, time.Time, bool, string)) error {
	if err := conn.WriteJSON(map[string]string{"type": "join", "room": "latest"}); err != nil {
		return err
	}
	// Wait for the joined ack before the read loop. An error frame ends
	// the session so the runner reconnects.
	if err := conn.SetReadDeadline(time.Now().Add(30 * time.Second)); err != nil {
		return err
	}
	joined := false
	for !joined {
		var f solanaTrackerFrame
		if err := conn.ReadJSON(&f); err != nil {
			return err
		}
		switch f.Type {
		case "joined":
			joined = true
		case "error":
			return fmt.Errorf("solanatracker: %s", string(f.Data))
		}
	}
	// Solana Tracker documents no server heartbeat, so liveness is
	// client-driven: ping every 60s and extend the read deadline on every
	// pong. The 5-minute deadline only fires when pings go unanswered,
	// i.e. a true zombie socket.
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
		// decoding: every feed is scored on the harness clock, decode
		// time included.
		_, data, err := conn.ReadMessage()
		at := time.Now()
		if err != nil {
			if ctx.Err() == nil {
				log.Printf("solanatracker: read: %v", err)
			}
			return err
		}
		var f solanaTrackerFrame
		if err := json.Unmarshal(data, &f); err != nil {
			// One undecodable frame must not drop a healthy socket; the
			// counter makes a protocol drift visible instead.
			log.Printf("solanatracker: decode: %v", err)
			decodeErrors.WithLabelValues("solanatracker", "undocumented").Inc()
			continue
		}
		if f.Type != "message" {
			continue
		}
		var d solanaTrackerData
		if err := json.Unmarshal(f.Data, &d); err != nil {
			log.Printf("solanatracker: payload: %v", err)
			decodeErrors.WithLabelValues("solanatracker", "undocumented").Inc()
			continue
		}
		if mint, sig, ok := solanaTrackerLaunch(d); ok {
			onLaunch(mint, at, false, sig)
		}
	}
}
