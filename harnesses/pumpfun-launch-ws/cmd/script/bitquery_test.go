package main

// Fixtures hand-shaped from the Bitquery docs: the graphql-ws handshake
// (connection_init / connection_ack / start / data / ka) and the
// graphql-transport-ws variant (connection_init / connection_ack /
// subscribe / next / pong), both described at
// docs.bitquery.io/docs/subscriptions/websockets, and the result tree from
// docs.bitquery.io/docs/blockchain/Solana/Pumpfun/Pump-Fun-API/. No live
// calls: the loopback server plays the subscription.

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// testWSServerSub upgrades with the given subprotocols offered, so a test
// pins which frame set the server negotiates.
func testWSServerSub(t *testing.T, subprotocols []string, handle func(conn *websocket.Conn)) *httptest.Server {
	t.Helper()
	up := websocket.Upgrader{Subprotocols: subprotocols}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := up.Upgrade(w, r, nil)
		if err != nil {
			t.Errorf("upgrade: %v", err)
			return
		}
		handle(conn)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// dialTestSub dials offering both documented subprotocols, like the
// production dialer does.
func dialTestSub(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	d := *websocket.DefaultDialer
	d.Subprotocols = []string{"graphql-ws", "graphql-transport-ws"}
	conn, _, err := d.Dial(url, nil)
	if err != nil {
		t.Fatalf("dial %s: %v", url, err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

// bitqueryLaunch is one emitted launch, for assertion.
type bitqueryLaunch struct {
	mint string
	sig  string
}

// handshake reads connection_init and answers connection_ack, then returns.
func bitqueryHandshake(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	var init map[string]string
	if err := conn.ReadJSON(&init); err != nil {
		t.Errorf("read connection_init: %v", err)
		return
	}
	if init["type"] != "connection_init" {
		t.Errorf("first frame = %q, want connection_init", init["type"])
	}
	if err := conn.WriteJSON(map[string]string{"type": "connection_ack"}); err != nil {
		t.Errorf("write connection_ack: %v", err)
	}
}

// bitqueryFrame1 builds one data/next frame carrying the given instructions.
func bitqueryFrame1(id, frameType string, instructions []any) map[string]any {
	return map[string]any{
		"id":      id,
		"type":    frameType,
		"payload": map[string]any{"data": map[string]any{"Solana": map[string]any{"Instructions": instructions}}},
	}
}

func bjInstruction(accounts []any, sig string) map[string]any {
	return map[string]any{
		"Instruction": map[string]any{"Accounts": accounts},
		"Transaction": map[string]any{"Signature": sig},
	}
}

func bjAccount(address, mint string) map[string]any {
	return map[string]any{"Address": address, "Token": map[string]any{"Mint": mint}}
}

// The legacy graphql-ws frame set: start, data, ka. One message carries two
// Instructions (both are launches); an account without Token.Mint falls
// back to its address; ka keeps the session alive without emitting.
func TestBitqueryGraphQLWSFrameSet(t *testing.T) {
	srv := testWSServerSub(t, []string{"graphql-ws"}, func(conn *websocket.Conn) {
		defer conn.Close() // a hijacked conn is not closed by the handler returning
		bitqueryHandshake(t, conn)
		var start map[string]any
		if err := conn.ReadJSON(&start); err != nil {
			t.Errorf("read start: %v", err)
			return
		}
		if start["type"] != "start" {
			t.Errorf("subscribe frame = %v, want type start", start["type"])
		}
		f1 := bitqueryFrame1("1", "data", []any{
			bjInstruction([]any{bjAccount("acc0", "mintA")}, "sigA"),
			bjInstruction([]any{bjAccount("acc1", "mintB")}, "sigB"),
		})
		if err := conn.WriteJSON(f1); err != nil {
			t.Errorf("write data: %v", err)
			return
		}
		f2 := bitqueryFrame1("1", "data", []any{
			bjInstruction([]any{bjAccount("mintC", "")}, "sigC"),
		})
		if err := conn.WriteJSON(f2); err != nil {
			t.Errorf("write data: %v", err)
			return
		}
		if err := conn.WriteJSON(map[string]string{"type": "ka"}); err != nil {
			t.Errorf("write ka: %v", err)
			return
		}
		// Return: the deferred Close ends the session; the protocol
		// returns the close error, which is the runner's normal
		// reconnect path. The launches above are what we assert.
	})

	var got []bitqueryLaunch
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = (&bitqueryFeed{token: "t"}).protocol(ctx, dialTestSub(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, sig string) {
		got = append(got, bitqueryLaunch{mint: mint, sig: sig})
	})
	want := []bitqueryLaunch{{"mintA", "sigA"}, {"mintB", "sigB"}, {"mintC", "sigC"}}
	if len(got) != len(want) {
		t.Fatalf("launches = %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("launch %d = %+v, want %+v", i, got[i], want[i])
		}
	}
}

// The graphql-transport-ws frame set: subscribe, next, pong.
func TestBitqueryGraphQLTransportWSFrameSet(t *testing.T) {
	srv := testWSServerSub(t, []string{"graphql-transport-ws"}, func(conn *websocket.Conn) {
		defer conn.Close()
		bitqueryHandshake(t, conn)
		var sub map[string]any
		if err := conn.ReadJSON(&sub); err != nil {
			t.Errorf("read subscribe: %v", err)
			return
		}
		if sub["type"] != "subscribe" {
			t.Errorf("subscribe frame = %v, want type subscribe", sub["type"])
		}
		f := bitqueryFrame1("1", "next", []any{
			bjInstruction([]any{bjAccount("acc0", "mintA")}, "sigA"),
		})
		if err := conn.WriteJSON(f); err != nil {
			t.Errorf("write next: %v", err)
			return
		}
		if err := conn.WriteJSON(map[string]string{"type": "pong"}); err != nil {
			t.Errorf("write pong: %v", err)
			return
		}
	})

	var got []bitqueryLaunch
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = (&bitqueryFeed{token: "t"}).protocol(ctx, dialTestSub(t, wsURL(t, srv)), func(mint string, _ time.Time, _ bool, sig string) {
		got = append(got, bitqueryLaunch{mint: mint, sig: sig})
	})
	want := []bitqueryLaunch{{"mintA", "sigA"}}
	if len(got) != len(want) || got[0] != want[0] {
		t.Errorf("launches = %+v, want %+v", got, want)
	}
}

// Both documented mint shapes: the first non-empty Accounts[].Token.Mint
// wins, and with no Token.Mint anywhere the first account's address is the
// mint. An instruction with no accounts emits nothing.
func TestBitqueryMintShapes(t *testing.T) {
	mk := func(accounts ...bitqueryAccount) bitqueryInstruction {
		var in bitqueryInstruction
		in.Instruction.Accounts = accounts
		return in
	}
	acc := func(address, mint string) bitqueryAccount {
		var a bitqueryAccount
		a.Address = address
		a.Token.Mint = mint
		return a
	}
	if got := bitqueryMint(mk(acc("acc0", ""), acc("acc1", "mintA"), acc("acc2", "mintB"))); got != "mintA" {
		t.Errorf("first non-empty Token.Mint = %q, want mintA", got)
	}
	if got := bitqueryMint(mk(acc("mintC", ""), acc("acc1", ""))); got != "mintC" {
		t.Errorf("no Token.Mint: fallback = %q, want mintC (Accounts[0].Address)", got)
	}
	if got := bitqueryMint(mk()); got != "" {
		t.Errorf("no accounts: mint = %q, want empty", got)
	}
}

// error and complete frames end the session so the runner reconnects; they
// are not decode errors.
func TestBitqueryErrorAndCompleteEndSession(t *testing.T) {
	for _, tc := range []struct{ name, frameType string }{
		{"error", "error"},
		{"complete", "complete"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := testWSServer(t, func(conn *websocket.Conn) {
				defer conn.Close()
				bitqueryHandshake(t, conn)
				var start map[string]any
				if err := conn.ReadJSON(&start); err != nil {
					return
				}
				conn.WriteJSON(map[string]any{"id": "1", "type": tc.frameType, "payload": "nope"})
			})
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			err := (&bitqueryFeed{token: "t"}).protocol(ctx, dialTest(t, wsURL(t, srv)), func(string, time.Time, bool, string) {
				t.Errorf("unexpected launch on a %s frame", tc.frameType)
			})
			if err == nil {
				t.Errorf("%s frame: protocol returned nil, want an error so the runner reconnects", tc.frameType)
			}
		})
	}
}

// graphql-transport-ws: a server ping gets a pong back, or the server
// closes the socket. The subscription also asks for successful
// transactions only.
func TestBitqueryAnswersPingAndFiltersFailed(t *testing.T) {
	gotPong := make(chan bool, 1)
	srv := testWSServerSub(t, []string{"graphql-transport-ws"}, func(conn *websocket.Conn) {
		defer conn.Close()
		bitqueryHandshake(t, conn)
		var sub struct {
			Type    string            `json:"type"`
			Payload map[string]string `json:"payload"`
		}
		if err := conn.ReadJSON(&sub); err != nil {
			t.Errorf("read subscribe: %v", err)
			return
		}
		if !strings.Contains(sub.Payload["query"], "Transaction: {Result: {Success: true}}") {
			t.Errorf("subscription does not filter failed transactions: %s", sub.Payload["query"])
		}
		if err := conn.WriteJSON(map[string]string{"type": "ping"}); err != nil {
			t.Errorf("write ping: %v", err)
			return
		}
		var reply map[string]string
		_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		gotPong <- conn.ReadJSON(&reply) == nil && reply["type"] == "pong"
	})
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = (&bitqueryFeed{token: "t"}).protocol(ctx, dialTestSub(t, wsURL(t, srv)), func(string, time.Time, bool, string) {})
	if !<-gotPong {
		t.Error("no pong after a server ping")
	}
}
