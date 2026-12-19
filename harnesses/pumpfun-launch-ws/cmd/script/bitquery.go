package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/gorilla/websocket"
)

// bitqueryFeed is the Bitquery streaming adapter.
//
// Protocol (https://docs.bitquery.io/docs/authorization/websocket/ and
// https://docs.bitquery.io/docs/subscriptions/websockets):
//   - wss://streaming.bitquery.io/graphql?token=<BITQUERY_TOKEN>, a paid
//     token (bitquery.io/pricing)
//   - handshake: send {"type":"connection_init"}, wait for
//     {"type":"connection_ack"}, then start the subscription
//   - the docs support two frame sets; the dialer requests both and the
//     protocol follows whichever the server negotiates. graphql-ws uses
//     start/data/ka; graphql-transport-ws uses subscribe/next/pong.
//   - error and complete frames end the session; the runner reconnects.
//
// The subscription (https://docs.bitquery.io/docs/blockchain/Solana/Pumpfun/Pump-Fun-API/)
// selects every Solana instruction calling the pump program's create or
// create_v2 method. One message can carry several Instructions; each is a
// launch. Create events carry the transaction's Signature for the
// commitment sampler. The docs name no commitment level, so the row is
// labelled commitment=undocumented.
type bitqueryFeed struct{ token string }

func (b *bitqueryFeed) spec() feedSpec {
	return feedSpec{
		key:      feedKey{provider: "bitquery", commitment: "undocumented"},
		dial:     bitqueryDialer(b.token),
		protocol: b.protocol,
	}
}

// bitqueryQuery is the pump.fun create subscription from Bitquery's Pump
// Fun API docs, trimmed to the fields the race needs, plus the success
// filter Bitquery's own Solana Instructions subscriptions use (Transaction:
// {Result: {Success: true}}, docs.bitquery.io solana-instructions): a failed create never
// lands, and the race book would count it against Bitquery as unconfirmed.
const bitqueryQuery = `subscription {
  Solana {
    Instructions(where: {Instruction: {Program: {Method: {in: ["create", "create_v2"]}, Name: {is: "pump"}}}, Transaction: {Result: {Success: true}}}) {
      Instruction {
        Accounts {
          Address
          Token {
            Mint
          }
        }
      }
      Transaction {
        Signature
      }
    }
  }
}`

// bitqueryDialer dials the streaming endpoint with the token in the query
// string, requesting both documented subprotocols. The negotiated one
// decides the frame set (see protocol).
func bitqueryDialer(token string) func(context.Context) (*websocket.Conn, error) {
	d := *websocket.DefaultDialer
	d.Subprotocols = []string{"graphql-ws", "graphql-transport-ws"}
	url := "wss://streaming.bitquery.io/graphql?token=" + token
	return func(ctx context.Context) (*websocket.Conn, error) {
		cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		conn, _, err := d.DialContext(cctx, url, nil)
		if err != nil {
			return nil, err
		}
		return conn, nil
	}
}

// bitqueryFrame is one message of either frame set. Both use
// connection_init/connection_ack and carry results under payload; they
// differ only in the names the protocol switch below handles.
type bitqueryFrame struct {
	ID      string          `json:"id,omitempty"`
	Type    string          `json:"type"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type bitqueryAccount struct {
	Address string `json:"Address"`
	Token   struct {
		Mint string `json:"Mint"`
	} `json:"Token"`
}

type bitqueryInstruction struct {
	Instruction struct {
		Accounts []bitqueryAccount `json:"Accounts"`
	} `json:"Instruction"`
	Transaction struct {
		Signature string `json:"Signature"`
	} `json:"Transaction"`
}

// bitqueryData is the payload of a data/next frame: the subscription's
// result tree. One message can carry several Instructions.
type bitqueryData struct {
	Data struct {
		Solana struct {
			Instructions []bitqueryInstruction `json:"Instructions"`
		} `json:"Solana"`
	} `json:"data"`
}

// bitqueryMint picks the mint out of one instruction's account list: the
// first non-empty Accounts[].Token.Mint, else the first account's address.
// A create instruction names its mint directly or through the token account
// that carries it; both shapes appear in the docs' examples.
func bitqueryMint(in bitqueryInstruction) string {
	for _, a := range in.Instruction.Accounts {
		if a.Token.Mint != "" {
			return a.Token.Mint
		}
	}
	if len(in.Instruction.Accounts) > 0 {
		return in.Instruction.Accounts[0].Address
	}
	return ""
}

func (b *bitqueryFeed) protocol(ctx context.Context, conn *websocket.Conn, onLaunch func(string, time.Time, bool, string)) error {
	if err := conn.WriteJSON(map[string]string{"type": "connection_init"}); err != nil {
		return err
	}
	// The frame set follows the negotiated subprotocol: graphql-ws uses
	// start/data/ka, graphql-transport-ws uses subscribe/next/pong. An
	// unnegotiated server gets the original graphql-ws frame set.
	startType, dataType, keepaliveType := "start", "data", "ka"
	if conn.Subprotocol() == "graphql-transport-ws" {
		startType, dataType, keepaliveType = "subscribe", "next", "pong"
	}
	// Wait for the ack before starting the subscription.
	if err := conn.SetReadDeadline(time.Now().Add(30 * time.Second)); err != nil {
		return err
	}
	acked := false
	for !acked {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return err
		}
		var f bitqueryFrame
		if err := json.Unmarshal(data, &f); err != nil {
			decodeErrors.WithLabelValues("bitquery", "undocumented").Inc()
			continue
		}
		switch f.Type {
		case "connection_ack":
			acked = true
		case "error":
			return fmt.Errorf("bitquery: connection error: %s", string(f.Payload))
		}
	}
	if err := conn.WriteJSON(map[string]any{
		"id":      "1",
		"type":    startType,
		"payload": map[string]string{"query": bitqueryQuery},
	}); err != nil {
		return err
	}
	// Websocket-level pings are control frames that do not return from
	// ReadMessage, so they reset the read deadline explicitly. Bitquery's
	// own keepalive (ka/pong) is a data frame and is covered by the
	// deadline reset at the top of the loop.
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(2 * time.Minute))
	})
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		_ = conn.SetReadDeadline(time.Now().Add(2 * time.Minute))
		// Stamp the arrival the moment the bytes land, before any
		// decoding: every feed is scored on the harness clock, decode
		// time included.
		_, data, err := conn.ReadMessage()
		at := time.Now()
		if err != nil {
			if ctx.Err() == nil {
				log.Printf("bitquery: read: %v", err)
			}
			return err
		}
		var f bitqueryFrame
		if err := json.Unmarshal(data, &f); err != nil {
			// One undecodable frame must not drop a healthy socket; the
			// counter makes a protocol drift visible instead.
			log.Printf("bitquery: decode: %v", err)
			decodeErrors.WithLabelValues("bitquery", "undocumented").Inc()
			continue
		}
		switch f.Type {
		case keepaliveType:
			// liveness only; the deadline reset above covers it
		case "ping":
			// graphql-transport-ws: the server pings and expects a pong
			// back, or it closes the socket.
			if err := conn.WriteJSON(map[string]string{"type": "pong"}); err != nil {
				return err
			}
		case dataType:
			var d bitqueryData
			if err := json.Unmarshal(f.Payload, &d); err != nil {
				log.Printf("bitquery: payload: %v", err)
				decodeErrors.WithLabelValues("bitquery", "undocumented").Inc()
				continue
			}
			for _, in := range d.Data.Solana.Instructions {
				if mint := bitqueryMint(in); mint != "" {
					onLaunch(mint, at, false, in.Transaction.Signature)
				}
			}
		case "error":
			return fmt.Errorf("bitquery: subscription error: %s", string(f.Payload))
		case "complete":
			return fmt.Errorf("bitquery: server completed the subscription")
		}
	}
}
