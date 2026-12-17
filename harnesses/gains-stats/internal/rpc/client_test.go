package rpc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

const secret = "k3y-0f-the-provider"

func TestDial_ErrorHidesEndpoint(t *testing.T) {
	_, err := Dial(context.Background(), "https://rpc.example/"+secret+"/%zz", 100)

	if err == nil || strings.Contains(err.Error(), secret) {
		t.Fatalf("err = %v, want an error without the endpoint", err)
	}
}

func TestHead_UnreachableErrorHidesEndpoint(t *testing.T) {
	srv := httptest.NewServer(nil)
	endpoint := srv.URL + "/" + secret
	srv.Close()
	c, err := Dial(context.Background(), endpoint, 100)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.sleep = func(context.Context, time.Duration) error { return nil }

	_, err = c.Head(context.Background())

	if err == nil || strings.Contains(err.Error(), secret) {
		t.Fatalf("err = %v, want an error without the endpoint", err)
	}
}

type scripted struct {
	mu      sync.Mutex
	replies []string
	calls   int
}

func (s *scripted) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID json.RawMessage `json:"id"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	s.mu.Lock()
	reply := s.replies[min(s.calls, len(s.replies)-1)]
	s.calls++
	s.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	_, _ = fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,%s}`, req.ID, reply)
}

func dialScripted(t *testing.T, replies ...string) (*Client, *scripted) {
	t.Helper()
	s := &scripted{replies: replies}
	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)
	c, err := Dial(context.Background(), srv.URL, 1_000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	c.sleep = func(context.Context, time.Duration) error { return nil }
	return c, s
}

func TestHeader_NullBlock(t *testing.T) {
	c, _ := dialScripted(t, `"result":null`)

	_, err := c.HeaderAt(context.Background(), 7)

	if !errors.Is(err, ErrNullResult) {
		t.Fatalf("err = %v, want ErrNullResult", err)
	}
}

func TestLogs_NullResult(t *testing.T) {
	c, _ := dialScripted(t, `"result":null`)

	_, err := c.Logs(context.Background(), 1, 10, nil, nil)

	if !errors.Is(err, ErrNullResult) {
		t.Fatalf("err = %v, want ErrNullResult", err)
	}
}

func TestLogs_RateLimitIsRetriedWithoutShrinking(t *testing.T) {
	c, s := dialScripted(t,
		`"error":{"code":-32005,"message":"rate limit exceeded"}`,
		`"result":[]`,
	)

	_, err := c.Logs(context.Background(), 1, 10, nil, nil)

	if err != nil || s.calls != 2 || c.window != 1_000 {
		t.Fatalf("err = %v after %d calls, window %d; want nil, 2, 1000", err, s.calls, c.window)
	}
}
