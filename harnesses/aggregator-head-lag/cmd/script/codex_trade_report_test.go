package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestCodexReportSubscriptionEndKeepsSocket(t *testing.T) {
	const region = "codex-report-end-test"
	cases := map[string]string{
		"complete":         `{"type":"complete","id":"report_0"}`,
		"next with errors": `{"type":"next","id":"report_0","payload":{"errors":[{"message":"Cannot query field priceUsd"}],"data":null}}`,
	}
	for name, reportEnd := range cases {
		t.Run(name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				conn, err := (&websocket.Upgrader{Subprotocols: []string{"graphql-transport-ws"}}).Upgrade(w, r, nil)
				if err != nil {
					return
				}
				defer conn.Close()
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
				_ = conn.WriteMessage(websocket.TextMessage, []byte(`{"type":"connection_ack"}`))
				for range 2 {
					if _, _, err := conn.ReadMessage(); err != nil {
						return
					}
				}
				for _, frame := range []string{reportEnd, `{"type":"complete","id":"headlag_0"}`} {
					if err := conn.WriteMessage(websocket.TextMessage, []byte(frame)); err != nil {
						return
					}
				}
				_, _, _ = conn.ReadMessage()
			}))
			defer srv.Close()

			endpoint := "ws" + strings.TrimPrefix(srv.URL, "http")
			config := &Config{CodexAPIKey: "key", MonitorRegion: region}
			pool := HeadLagPool{Name: "bnb pool", NetworkID: 56, Address: "0x172fcd41e0913e95784454622d1c3724f546f849", ChainName: "bnb"}
			err := connectAndMonitorCodex(config, make(chan struct{}), newCodexSockets(region, "bnb"), "[test]", "bnb", endpoint, []HeadLagPool{pool})

			var ended codexSubscriptionEnded
			if !errors.As(err, &ended) || ended.id != "headlag_0" {
				t.Fatalf("err = %v, want the socket to outlive report_0 and end on headlag_0", err)
			}
		})
	}
}

func TestCodexReports_DecodeError(t *testing.T) {
	const region = "codex-report-decode-test"
	payload := map[string]interface{}{"data": map[string]interface{}{"onEventsCreated": "changed"}}

	codexHandleReports(&Config{MonitorRegion: region}, "bnb", payload, time.Now())

	if got := testutil.ToFloat64(headLagErrors.WithLabelValues("codex", "bnb", "report_decode", region)); got != 1 {
		t.Errorf("codex report_decode errors = %v, want 1", got)
	}
}
