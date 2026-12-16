// reserve-report-freshness: OpenChainBench harness.
// Reads Aevum Watch's public JSON (reserve reports fingerprinted with keccak-256 and sealed on Ethereum
// the day they were first seen) and exposes per-issuer freshness gauges on /metrics.
// Data producer only: no keys, no wallets, one public HTTP GET per poll. Standard library only.
package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"
)

const maxBody = 8 << 20 // watch.json is ~180 KB today

func envInt(name string, def, min int) int {
	v, err := strconv.Atoi(os.Getenv(name))
	if err != nil {
		v = def
	}
	if v < min {
		v = min
	}
	return v
}

type state struct {
	mu             sync.Mutex
	watch          *Watch
	lastSuccessSec float64
	pollErrors     float64
	maxAgeSec      float64 // /healthz turns red when the last good poll is older than this
}

// healthy is true once a poll has succeeded and the last success is recent enough, so a harness whose polls
// keep failing after one good start doesn't stay green.
func (s *state) healthy(now float64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.lastSuccessSec > 0 && now-s.lastSuccessSec <= s.maxAgeSec
}

// metrics computes ages at scrape time from the last good copy, so they keep growing between polls and
// after a failed poll; the staleness of the copy itself shows in ocb_reserve_watch_updated_timestamp_seconds.
func (s *state) metrics(now float64) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var samples []Sample
	if s.watch != nil {
		samples = Compute(*s.watch, now)
	}
	samples = append(samples,
		Sample{"ocb_reserve_harness_last_success_timestamp_seconds", nil, s.lastSuccessSec},
		Sample{"ocb_reserve_harness_poll_errors_total", nil, s.pollErrors},
	)
	return Render(samples)
}

func (s *state) poll(client *http.Client, url string) {
	err := func() error {
		req, err := http.NewRequest(http.MethodGet, url, nil)
		if err != nil {
			return err
		}
		req.Header.Set("User-Agent", "openchainbench-reserve-report-freshness/1.0")
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return fmt.Errorf("HTTP %d", resp.StatusCode)
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
		if err != nil {
			return err
		}
		w, err := Decode(body)
		if err != nil {
			return err
		}
		s.mu.Lock()
		s.watch = &w
		s.lastSuccessSec = float64(time.Now().UnixMilli()) / 1000
		s.mu.Unlock()
		return nil
	}()
	if err != nil {
		s.mu.Lock()
		s.pollErrors++ // fail closed: keep the last good copy
		s.mu.Unlock()
		log.Printf("poll failed: %v", err)
	}
}

func main() {
	url := os.Getenv("SOURCE_URL")
	if url == "" {
		url = "https://aevumprotocol.io/watch.json"
	}
	port := envInt("PORT", 2112, 1)
	// Floors keep a bad value (0, negative, non-numeric) from turning the poll into a tight loop.
	pollSeconds := envInt("POLL_SECONDS", 3600, 60)
	timeoutMs := envInt("TIMEOUT_MS", 10000, 1000)

	// Three missed polls in a row turn /healthz red.
	s := &state{maxAgeSec: float64(3 * pollSeconds)}
	client := &http.Client{Timeout: time.Duration(timeoutMs) * time.Millisecond}

	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		io.WriteString(w, s.metrics(float64(time.Now().UnixMilli())/1000))
	})
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		if !s.healthy(float64(time.Now().UnixMilli()) / 1000) {
			http.Error(w, "no recent successful poll", http.StatusServiceUnavailable)
			return
		}
		io.WriteString(w, "ok")
	})

	// Listen first, then poll. Until the first poll succeeds, retry every minute, so a source outage at
	// deploy costs minutes of 503 on /healthz, not a full poll interval.
	go func() {
		for {
			s.poll(client, url)
			s.mu.Lock()
			wait := pollSeconds
			if s.lastSuccessSec == 0 {
				wait = 60
			}
			s.mu.Unlock()
			time.Sleep(time.Duration(wait) * time.Second)
		}
	}()

	log.Printf("reserve-report-freshness on :%d/metrics, source %s", port, url)
	log.Fatal(http.ListenAndServe(fmt.Sprintf(":%d", port), mux))
}
