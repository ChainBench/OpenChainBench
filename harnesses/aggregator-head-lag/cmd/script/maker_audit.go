package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	makerAuditEvery       = 20 * time.Second
	makerAuditWindow      = 50
	makerAuditMinSamples  = 10
	makerAuditMinAccuracy = 0.9
	makerAuditTimeout     = 10 * time.Second
	makerAuditDelay       = 15 * time.Second
	makerAuditQueue       = 16
	rpcMaxResponseBytes   = 4 << 20
)

var errTxNotFound = errors.New("transaction not found")

type signerLookup func(ctx context.Context, chain, hash string) (string, error)

type makerAuditJob struct {
	chain, region, hash string
	makers              map[string]string
	due                 time.Time
}

type makerAuditor struct {
	mu       sync.Mutex
	lastJob  map[string]time.Time
	outcomes map[string][]bool
	jobs     chan makerAuditJob
	signer   signerLookup
}

func newMakerAuditor(signer signerLookup) *makerAuditor {
	return &makerAuditor{
		lastJob:  map[string]time.Time{},
		outcomes: map[string][]bool{},
		jobs:     make(chan makerAuditJob, makerAuditQueue),
		signer:   signer,
	}
}

func (m *makerAuditor) offer(job makerAuditJob, now time.Time) {
	if len(job.makers) == 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if now.Sub(m.lastJob[job.chain]) < makerAuditEvery {
		return
	}
	job.due = now.Add(makerAuditDelay)
	select {
	case m.jobs <- job:
		m.lastJob[job.chain] = now
	default:
	}
}

func (m *makerAuditor) record(aggregator, chain string, match bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := aggregator + "|" + chain
	o := append(m.outcomes[k], match)
	if len(o) > makerAuditWindow {
		o = o[len(o)-makerAuditWindow:]
	}
	m.outcomes[k] = o
}

func (m *makerAuditor) trust(aggregator, chain string) rejection {
	m.mu.Lock()
	defer m.mu.Unlock()
	o := m.outcomes[aggregator+"|"+chain]
	if len(o) < makerAuditMinSamples {
		return rejectMakerUnverified
	}
	matches := 0
	for _, ok := range o {
		if ok {
			matches++
		}
	}
	if float64(matches)/float64(len(o)) < makerAuditMinAccuracy {
		return rejectMakerNotSigner
	}
	return ""
}

func (m *makerAuditor) audit(ctx context.Context, job makerAuditJob) {
	ctx, cancel := context.WithTimeout(ctx, makerAuditTimeout)
	defer cancel()
	signer, err := m.signer(ctx, job.chain, job.hash)
	if errors.Is(err, errTxNotFound) {
		RecordMakerAuditFailure(job.chain, job.region, "not_found")
		return
	}
	if err != nil {
		log.Printf("[HEAD-LAG][MAKER-AUDIT][%s] signer lookup for %q: %q", job.chain, job.hash, err.Error())
		RecordMakerAuditFailure(job.chain, job.region, "rpc_error")
		return
	}
	signer = normalizeMaker(signer)
	for aggregator, maker := range job.makers {
		match := maker == signer
		m.record(aggregator, job.chain, match)
		RecordMakerAudit(aggregator, job.chain, job.region, match)
	}
}

func (m *makerAuditor) run(stopChan <-chan struct{}) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	for {
		select {
		case <-stopChan:
			return
		case job := <-m.jobs:
			select {
			case <-stopChan:
				return
			case <-time.After(time.Until(job.due)):
			}
			m.audit(ctx, job)
		}
	}
}

func signerRPCURL(chain string) string {
	if v := strings.TrimSpace(os.Getenv("SIGNER_RPC_URL_" + strings.ToUpper(chain))); v != "" {
		return v
	}
	switch chain {
	case "base":
		return "https://base-rpc.publicnode.com"
	case "bnb":
		return "https://bsc-rpc.publicnode.com"
	case "solana":
		return "https://api.mainnet-beta.solana.com"
	case "robinhood":
		return "https://rpc.mainnet.chain.robinhood.com"
	}
	return ""
}

func rpcSigner(client *http.Client) signerLookup {
	return func(ctx context.Context, chain, hash string) (string, error) {
		endpoint := signerRPCURL(chain)
		if endpoint == "" {
			return "", fmt.Errorf("no signer endpoint for %s", chain)
		}
		if chain == "solana" {
			var tx struct {
				Transaction struct {
					Message struct {
						AccountKeys []string `json:"accountKeys"`
					} `json:"message"`
				} `json:"transaction"`
			}
			params := []any{hash, map[string]any{"encoding": "json", "commitment": "confirmed", "maxSupportedTransactionVersion": 1}}
			if err := rpcCall(ctx, client, endpoint, "getTransaction", params, &tx); err != nil {
				return "", err
			}
			if len(tx.Transaction.Message.AccountKeys) == 0 {
				return "", errTxNotFound
			}
			return tx.Transaction.Message.AccountKeys[0], nil
		}
		var tx struct {
			From string `json:"from"`
		}
		if err := rpcCall(ctx, client, endpoint, "eth_getTransactionByHash", []any{hash}, &tx); err != nil {
			return "", err
		}
		if tx.From == "" {
			return "", errTxNotFound
		}
		return tx.From, nil
	}
}

func withoutURL(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		return ue.Err
	}
	return err
}

func rpcCall(ctx context.Context, client *http.Client, endpoint, method string, params []any, out any) error {
	body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("%s: %w", method, withoutURL(err))
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("%s: %w", method, withoutURL(err))
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: HTTP %d", method, resp.StatusCode)
	}
	var env struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, rpcMaxResponseBytes)).Decode(&env); err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	if env.Error != nil {
		return fmt.Errorf("%s: %s", method, env.Error.Message)
	}
	if len(env.Result) == 0 || string(env.Result) == "null" {
		return errTxNotFound
	}
	return json.Unmarshal(env.Result, out)
}
