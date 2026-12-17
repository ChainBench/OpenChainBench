package publish

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"

	"github.com/ChainBench/OpenChainBench/harnesses/kit/atomicfile"
	"github.com/mobula/perp-markets/internal/snapshot"
)

const publicFileMode = 0o644

type Publisher struct {
	path string

	mu     sync.RWMutex
	latest []byte
}

func NewPublisher(path string) *Publisher {
	return &Publisher{path: path}
}

func (p *Publisher) Publish(s snapshot.Snapshot) error {
	body, err := json.Marshal(s)
	if err != nil {
		return fmt.Errorf("encode snapshot: %w", err)
	}
	if err := atomicfile.Write(p.path, body, publicFileMode); err != nil {
		return err
	}
	p.mu.Lock()
	p.latest = body
	p.mu.Unlock()
	return nil
}

func (p *Publisher) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	p.mu.RLock()
	body := p.latest
	p.mu.RUnlock()
	if body == nil {
		http.Error(w, "snapshot not built yet", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(body)
}
