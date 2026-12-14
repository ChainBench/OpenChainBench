package main

import (
	"errors"
	"net"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestRefConnect_SilentSubscription(t *testing.T) {
	const hash = "0xab12"
	savedReference, savedPool := reference, poolTrades
	reference = &refClock{seen: map[string]refEntry{}}
	poolTrades = &refClock{seen: map[string]refEntry{}}
	t.Cleanup(func() { reference, poolTrades = savedReference, savedPool })

	url := serveWS(t, nil, func(conn *websocket.Conn) {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
		if writeFrames(conn,
			`{"jsonrpc":"2.0","id":1,"result":"0x1"}`,
			`{"method":"eth_subscription","params":{"result":{"transactionHash":"`+hash+`"}}}`,
		) != nil {
			return
		}
		_, _, _ = conn.ReadMessage()
	})
	stop := make(chan struct{})
	result := make(chan error, 1)

	go func() {
		pool := HeadLagPool{ChainName: "base", Address: "0xpool"}
		result <- refConnect(pool, url, 200*time.Millisecond, stop)
	}()

	select {
	case err := <-result:
		var timeout net.Error
		if !errors.As(err, &timeout) || !timeout.Timeout() {
			t.Errorf("err = %v, want a read timeout", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("refConnect still waits on a silent subscription")
	}
	if !poolTrades.has("base", hash) {
		t.Error("the trade delivered before the silence was not recorded")
	}
}
