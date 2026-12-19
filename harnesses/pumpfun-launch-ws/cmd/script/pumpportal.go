package main

import (
	"context"
	"encoding/json"
	"log"
	"time"

	"github.com/gorilla/websocket"
)

// pumpportalFeed is the PumpPortal new-token adapter.
//
// Protocol (pumpportal.fun data api docs):
//   - wss://pumpportal.fun/api/data, keyless works; an optional key rides
//     as ?api-key= when PUMPPORTAL_KEY is set
//   - after the socket opens, send {"method":"subscribeNewToken"}
//   - the server pushes token events; a pump.fun bonding-curve launch has
//     txType "create" AND pool "pump"
//
// The pool filter is the whole trick: PumpPortal reports creates for every
// bonding curve it sees, and only pool == "pump" is a pump.fun launch. The
// FAQ (https://pumpportal.fun/FAQ, "How fast is the PumpPortal realtime
// data websocket?") places the feed at processed commitment: "Data from the
// PumpPortal websocket is at the 'processed' commitment level, and will
// typically be less than 100 msec delayed behind gRPC data if you run a
// server in New York." So the feed is labelled commitment=processed. Create
// events carry the transaction's "signature" for the commitment sampler.
type pumpportalFeed struct{ key string }

// pumpportalURL is the subscribeNewToken endpoint. Keyless by default;
// the optional PUMPPORTAL_KEY rides as ?api-key= when set.
func pumpportalURL(key string) string {
	if key == "" {
		return "wss://pumpportal.fun/api/data"
	}
	return "wss://pumpportal.fun/api/data?api-key=" + key
}

func (p *pumpportalFeed) spec() feedSpec {
	return feedSpec{
		key:      feedKey{provider: "pumpportal", commitment: "processed"},
		dial:     defaultDialer(pumpportalURL(p.key)),
		protocol: p.protocol,
	}
}

// pumpportalMsg is the token event envelope. Only the fields that decide
// whether the event is a pump.fun launch are decoded.
type pumpportalMsg struct {
	TxType    string `json:"txType"`
	Pool      string `json:"pool"`
	Mint      string `json:"mint"`
	Signature string `json:"signature"`
}

func (p *pumpportalFeed) protocol(ctx context.Context, conn *websocket.Conn, onLaunch func(string, time.Time, bool, string)) error {
	if err := conn.WriteJSON(map[string]string{"method": "subscribeNewToken"}); err != nil {
		return err
	}
	// PumpPortal documents no server heartbeat and the token stream can
	// go quiet for minutes, so liveness is client-driven: ping every 60s
	// and extend the read deadline on every pong. The 5-minute deadline
	// only fires when pings go unanswered, i.e. a true zombie socket; a
	// pong is a control frame that does not return from ReadJSON, so it
	// must reset the deadline explicitly.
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
		// decoding: every feed is scored on the harness clock from the
		// same instant, decode time included.
		_, data, err := conn.ReadMessage()
		at := time.Now()
		if err != nil {
			if ctx.Err() == nil {
				log.Printf("pumpportal: read: %v", err)
			}
			return err
		}
		var m pumpportalMsg
		if err := json.Unmarshal(data, &m); err != nil {
			// One undecodable frame must not drop a healthy socket; the
			// counter makes a protocol drift visible instead.
			log.Printf("pumpportal: decode: %v", err)
			decodeErrors.WithLabelValues("pumpportal", "processed").Inc()
			continue
		}
		if isPumpLaunch(m) {
			onLaunch(m.Mint, at, false, m.Signature)
		}
	}
}

// isPumpLaunch reports whether a PumpPortal event is a pump.fun bonding
// curve create. Everything else (migrates, other pools, non-create tx
// types) is filtered out here so the race book only ever sees launches.
func isPumpLaunch(m pumpportalMsg) bool {
	return m.TxType == "create" && m.Pool == "pump" && m.Mint != ""
}
