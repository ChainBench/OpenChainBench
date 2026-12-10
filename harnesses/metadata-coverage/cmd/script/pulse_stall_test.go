package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// pulseTestServer accepts the subscription, then hands the socket to serve
// and keeps it open until the test ends.
func pulseTestServer(t *testing.T, serve func(c *websocket.Conn, done <-chan struct{})) string {
	t.Helper()
	done := make(chan struct{})
	up := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		if _, _, err := c.ReadMessage(); err != nil {
			return
		}
		serve(c, done)
		<-done
	}))
	t.Cleanup(func() { close(done); srv.Close() })
	return "ws" + strings.TrimPrefix(srv.URL, "http")
}

func runPulseSession(t *testing.T, url string, limits pulseLimits) (bool, error) {
	t.Helper()
	type result struct {
		got bool
		err error
	}
	stop := make(chan struct{})
	defer close(stop)
	ch := make(chan result, 1)
	go func() {
		got, err := pulseFeederSession(url, limits, &Config{MobulaAPIKey: "test"}, stop)
		ch <- result{got, err}
	}()
	select {
	case r := <-ch:
		return r.got, r.err
	case <-time.After(5 * time.Second):
		t.Fatal("session still blocked on a quiet feed")
		return false, nil
	}
}

// The 2026-12-01 failure: tokens flow, then the open socket goes silent.
func TestPulseSessionEndsWhenSocketGoesSilent(t *testing.T) {
	url := pulseTestServer(t, func(c *websocket.Conn, _ <-chan struct{}) {
		_ = c.WriteMessage(websocket.TextMessage, []byte(`{"type":"new-token","payload":{"token":{"source":"not-a-launchpad","token":{"address":"a","chainId":"evm:56"}}}}`))
	})
	got, err := runPulseSession(t, url, pulseLimits{read: 100 * time.Millisecond, newToken: time.Minute})
	if err == nil || !strings.Contains(err.Error(), "read:") {
		t.Fatalf("err = %v, want a read timeout", err)
	}
	if !got {
		t.Error("gotToken = false, want true: the feed delivered one before going silent")
	}
}

func TestPulseSessionEndsWhenNoNewTokenArrives(t *testing.T) {
	url := pulseTestServer(t, func(c *websocket.Conn, done <-chan struct{}) {
		for {
			select {
			case <-done:
				return
			case <-time.After(10 * time.Millisecond):
				if c.WriteMessage(websocket.TextMessage, []byte(`{"type":"update-token"}`)) != nil {
					return
				}
			}
		}
	})
	got, err := runPulseSession(t, url, pulseLimits{read: 2 * time.Second, newToken: 150 * time.Millisecond})
	if err == nil || !strings.Contains(err.Error(), "no new token") {
		t.Fatalf("err = %v, want the new-token limit", err)
	}
	if got {
		t.Error("gotToken = true, want false")
	}
}
