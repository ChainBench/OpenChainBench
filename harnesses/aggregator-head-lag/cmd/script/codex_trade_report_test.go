package main

import (
	"errors"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func runCodexFrames(t *testing.T, region string, frames ...string) error {
	t.Helper()
	endpoint := serveWS(t, []string{"graphql-transport-ws"}, func(conn *websocket.Conn) {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}
		_ = writeFrames(conn, `{"type":"connection_ack"}`)
		for range 2 {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
		if writeFrames(conn, frames...) != nil {
			return
		}
		_, _, _ = conn.ReadMessage()
	})
	config := &Config{CodexAPIKey: "key", MonitorRegion: region}
	pool := HeadLagPool{Name: "bnb pool", NetworkID: 56, Address: "0x172fcd41e0913e95784454622d1c3724f546f849", ChainName: "bnb"}
	sockets := newCodexSockets(region, "graph")
	return connectAndMonitorCodex(config, make(chan struct{}), sockets, "[test]", "graph", endpoint,
		[]HeadLagPool{pool})
}

const codexRaceEnd = `{"type":"complete","id":"headlag_0"}`

func TestCodexReportSubscriptionEndKeepsSocket(t *testing.T) {
	const region = "codex-report-end-test"
	cases := map[string]string{
		"complete":         `{"type":"complete","id":"report_0"}`,
		"next with errors": `{"type":"next","id":"report_0","payload":{"errors":[{"message":"Cannot query field priceUsd"}],"data":null}}`,
	}
	for name, reportEnd := range cases {
		t.Run(name, func(t *testing.T) {
			err := runCodexFrames(t, region, reportEnd, codexRaceEnd)

			var ended codexSubscriptionEnded
			if !errors.As(err, &ended) || ended.id != "headlag_0" {
				t.Fatalf("err = %v, want the socket to outlive report_0 and end on headlag_0", err)
			}
		})
	}
}

func TestCodexReports_DecodeError(t *testing.T) {
	const region = "codex-report-decode-test"
	decodeErrors := headLagErrors.WithLabelValues("codex", "bnb", "report_decode", region)
	before := testutil.ToFloat64(decodeErrors)

	_ = runCodexFrames(t, region, `{"type":"next","id":"report_0","payload":{"data":{"onEventsCreated":"changed"}}}`, codexRaceEnd)

	if got := testutil.ToFloat64(decodeErrors) - before; got != 1 {
		t.Errorf("codex report_decode errors on bnb = %v, want 1", got)
	}
}

func TestCodexLiveFrameVerdict(t *testing.T) {
	const region = "codex-live-frame-test"
	const hash = "0x1a483c1a76ec82ec1c1a22c590b2ca1b49340e24aa58eee730d1d522208fa440"
	var msg CodexWSMessage
	mustDecode(t, readFrame(t, "codex"), &msg)

	saved := race
	race = newTestBook()
	t.Cleanup(func() { race = saved })
	now := time.Now()
	withPoolTrades(t, func(p *refClock) { p.observe("bnb", hash, now) })
	trustMakers(race, "bnb", "codex")
	complete := headLagReportVerdict.WithLabelValues("codex", "bnb", region, string(reportComplete))
	before := testutil.ToFloat64(complete)

	race.observe("codex", "bnb", region, hash, now, 0)
	codexHandleReportMessage(&Config{MonitorRegion: region}, "[test]", "bnb", msg, now)
	race.observe("okx", "bnb", region, hash, now, 0)
	race.report("okx", "bnb", region, hash, now, tradeReport{
		priceUSD: codexFixtureWBNBUSD, valueUSD: codexFixtureValueUSD,
	})
	race.resolve(now.Add(raceWindow + time.Second))

	if got := testutil.ToFloat64(complete) - before; got != 1 {
		t.Errorf("complete Codex reports = %v, want 1", got)
	}
}
