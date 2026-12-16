package main

import (
	"errors"
	"slices"
	"strings"
	"testing"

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

func TestCodexTradeVenue(t *testing.T) {
	if !slices.Contains(strings.Fields(codexReportEventFields), "exchangeName") {
		t.Fatal("the trade report must request exchangeName")
	}
	if slices.Contains(strings.Fields(codexRaceEventFields), "exchangeName") {
		t.Fatal("the race subscription must stay unchanged")
	}
	for _, tc := range []struct{ chain, venue string }{
		{"solana", "Orca"}, {"base", "Uniswap"}, {"bnb", "PancakeSwap"}, {"robinhood", "Uniswap"},
	} {
		t.Run(tc.chain, func(t *testing.T) {
			var e codexReportEvent
			mustDecode(t, []byte(`{"maker":"0x1","eventDisplayType":"Buy","token0SwapValueUsd":"5","data":{"priceUsdTotal":"14"},"exchangeName":"`+tc.venue+`"}`), &e)
			r := e.report()
			v := tradeVerdict{venues: poolVenues(tc.chain)}
			if r.missing() != "" || !v.venueMatches(r.venue) {
				t.Fatalf("venue %q, missing %q", r.venue, r.missing())
			}
		})
	}
}

func TestCodexMissingVenue(t *testing.T) {
	var e codexReportEvent
	mustDecode(t, []byte(`{"maker":"0x1","eventDisplayType":"Buy","token0SwapValueUsd":"5","data":{"priceUsdTotal":"14"},"exchangeName":null,"protocol":"UniswapV3"}`), &e)
	if got := e.report().missing(); got != rejectMissingVenue {
		t.Fatalf("null exchangeName with a protocol: got %q, want %q", got, rejectMissingVenue)
	}
}
