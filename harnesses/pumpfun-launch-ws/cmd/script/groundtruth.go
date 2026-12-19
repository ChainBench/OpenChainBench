package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/gorilla/websocket"
)

// GroundTruth emits one launch per chain-confirmed pump.fun create, with
// the harness wall clock at receipt. The chain is the reference for the
// whole benchmark: feeds are scored against it, never against each other.
//
// The ground truth runs the Yellowstone gRPC (gRPC-geyser) stream when
// GRPC_URL is set. Without one it falls back to the pump program's logs
// over RPC WebSocket (logsSubscribe) plus a getBlock backfill — the
// local-run path that needs nothing but a public RPC. Both paths confirm
// every candidate launch by decoding the same transaction, so one decoder
// serves both.
type GroundTruth interface {
	Run(ctx context.Context, out chan<- gtLaunch) // closes out when ctx is done
}

// rpcClient is the subset of the Solana JSON-RPC surface the harness uses.
// An interface so tests can drive the whole reader off recorded fixtures.
type rpcClient interface {
	GetSlot(ctx context.Context) (uint64, error)
	GetBlock(ctx context.Context, slot uint64) (json.RawMessage, error)
}

// chainGT is the production ground truth. With GRPC_URL set it runs the
// Yellowstone gRPC stream (yellowstone.go); otherwise it falls back to
// logsSubscribe for live launches, getSlot polling for slot tracking, and
// getBlock backfill for the slots the subscription missed while reconnecting.
type chainGT struct {
	wsURL     string
	rpcURL    string
	grpcURL   string
	grpcToken string
	client    rpcClient // overridable for tests
	gaps      gapSink   // race book gap recording; nil is fine
}

// gapSink records ground truth gap windows: wall clock windows in which the
// ground truth could not verify launches, so the race book does not charge
// feeds for downtime it could not see through. *RaceBook satisfies it.
type gapSink interface {
	ObserveGap(from, to time.Time)
	ObserveGapResolved(at time.Time)
}

// gtNotification is the wire shape of a logsSubscribe notification. The
// launch payload is nested, not flat: params.result.value carries
// signature, err and logs, with params.result.context.slot alongside.
// Same shape the solana-tx-landing harness parses off the same endpoint.
type gtNotification struct {
	Method string `json:"method"`
	Params struct {
		Result struct {
			Context struct {
				Slot uint64 `json:"slot"`
			} `json:"context"`
			Value struct {
				Signature string   `json:"signature"`
				Err       *any     `json:"err"`
				Logs      []string `json:"logs"`
			} `json:"value"`
		} `json:"result"`
	} `json:"params"`
}

// gtLaunches extracts the launch mints from one logsSubscribe
// notification. A transaction with err != null is a failed or reverted
// instruction set, not a launch, and contributes nothing.
func gtLaunches(n *gtNotification) []string {
	if n.Params.Result.Value.Err != nil {
		return nil
	}
	return scanCreateLogs(n.Params.Result.Value.Logs)
}

// maxBackfillSlots caps one reconnect backfill so a long outage cannot
// request a thousand blocks in a tight loop.
const maxBackfillSlots = 300

func (gt *chainGT) Run(ctx context.Context, out chan<- gtLaunch) {
	defer close(out)
	if gt.grpcURL != "" {
		gs := &geyserSource{
			grpcURL:   gt.grpcURL,
			grpcToken: gt.grpcToken,
			client:    gt.client,
			gaps:      gt.gaps,
		}
		gs.run(ctx, out)
		return
	}
	gt.runLogs(ctx, out)
}

// runLogs is the public-RPC fallback ground truth: logsSubscribe for live
// launches, getSlot polling for slot tracking, getBlock backfill for the
// slots a reconnect missed.
func (gt *chainGT) runLogs(ctx context.Context, out chan<- gtLaunch) {
	var lastSlot uint64
	var lastSlotAt time.Time // wall clock when lastSlot was the chain tip
	var dropAt time.Time     // when the live subscription last dropped
	for {
		if ctx.Err() != nil {
			return
		}
		// Slot poll first: it tells us where the subscription is missing.
		slot, err := gt.client.GetSlot(ctx)
		if err != nil {
			log.Printf("ground truth: getSlot: %v", err)
			if !sleepCtx(ctx, 2*time.Second) {
				return
			}
			continue
		}
		if lastSlot != 0 && slot > lastSlot {
			if gap := slot - lastSlot; gap > maxBackfillSlots {
				log.Printf("ground truth: backfill gap %d slots exceeds cap, skipping (slots %d..%d)", gap, lastSlot+1, slot-1)
				// The skipped slots are a ground truth hole: record the window
				// so the race book does not charge feeds for launches that
				// happened inside it.
				if gt.gaps != nil && !lastSlotAt.IsZero() {
					gt.gaps.ObserveGap(lastSlotAt, time.Now())
				}
			} else {
				// The blind window runs from the subscription drop until the
				// backfill completes; launches inside it are reported late.
				blindFrom := dropAt
				if blindFrom.IsZero() {
					blindFrom = lastSlotAt
				}
				if blindFrom.IsZero() {
					blindFrom = time.Now()
				}
				if gt.gaps != nil {
					gt.gaps.ObserveGap(blindFrom, time.Time{})
				}
				gt.backfill(ctx, lastSlot+1, slot-1, out, blindFrom)
				// Only close the window when the backfill actually ran to
				// completion; a cancelled context leaves the hole open.
				if gt.gaps != nil && ctx.Err() == nil {
					gt.gaps.ObserveGapResolved(time.Now())
				}
			}
		}
		lastSlot = slot
		lastSlotAt = time.Now()

		if !gt.subscribeOnce(ctx, &lastSlot, &lastSlotAt, out) {
			if ctx.Err() != nil {
				return
			}
			dropAt = time.Now()
			if !sleepCtx(ctx, 2*time.Second) {
				return
			}
		}
	}
}

// subscribeOnce opens one logsSubscribe connection and feeds launches to out
// until the connection drops or ctx is cancelled. It advances the slot
// watermark from the slots it delivers, so the next backfill only walks the
// true blind window instead of every slot the subscription already covered.
// Returns false when the connection ended (the caller reconnects).
func (gt *chainGT) subscribeOnce(ctx context.Context, lastSlot *uint64, lastSlotAt *time.Time, out chan<- gtLaunch) bool {
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, gt.wsURL, nil)
	if err != nil {
		log.Printf("ground truth: dial: %v", err)
		return false
	}
	defer conn.Close()

	sub := map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "logsSubscribe",
		"params": []any{
			map[string]any{"mentions": []string{pumpProgram}},
			map[string]any{"commitment": "confirmed"},
		},
	}
	if err := conn.WriteJSON(sub); err != nil {
		log.Printf("ground truth: subscribe: %v", err)
		return false
	}

	// Reader goroutine: the read side is the one that blocks, so a
	// cancellation-aware select lives here and the main loop can close
	// cleanly on shutdown.
	reads := make(chan *gtNotification, 16)
	closed := make(chan struct{})
	go func() {
		defer close(reads)
		defer close(closed)
		for {
			var n gtNotification
			if err := conn.ReadJSON(&n); err != nil {
				return
			}
			// logsSubscribe notifications arrive as "logsNotification";
			// the subscribe ack carries no method and is skipped.
			if n.Method != "logsNotification" {
				continue
			}
			reads <- &n
		}
	}()

	for {
		select {
		case <-ctx.Done():
			conn.Close()
			<-closed
			return false
		case n, ok := <-reads:
			if !ok {
				return false // connection dropped
			}
			// Every delivered slot is covered ground truth: advance the
			// watermark and its timestamp together.
			if s := n.Params.Result.Context.Slot; s > *lastSlot {
				*lastSlot = s
				*lastSlotAt = time.Now()
			}
			// Failed transactions (err != null) are not launches. This is
			// the path that filters reverted or rejected pump transactions.
			for _, mint := range gtLaunches(n) {
				select {
				case out <- gtLaunch{mint: mint, slot: n.Params.Result.Context.Slot, at: time.Now()}:
				case <-ctx.Done():
					conn.Close()
					<-closed
					return false
				}
			}
		}
	}
}

// backfill walks (from, to] with getBlock and emits the mints of every
// confirmed create transaction. A slot that cannot be read is counted and
// skipped; the counter is published as slots_unreadable_total so a ground
// truth gap is visible instead of silent.
func (gt *chainGT) backfill(ctx context.Context, from, to uint64, out chan<- gtLaunch, gapFrom time.Time) {
	for slot := from; slot <= to; slot++ {
		if ctx.Err() != nil {
			return
		}
		raw, err := getBlockRetry(ctx, gt.client, slot)
		if err != nil {
			log.Printf("ground truth: getBlock %d: %v", slot, err)
			slotsUnreadable.Inc()
			continue
		}
		for _, mint := range scanBlockCreate(raw) {
			select {
			case out <- gtLaunch{mint: mint, slot: slot, backfilled: true, at: time.Now(), gapFrom: gapFrom}:
			case <-ctx.Done():
				return
			}
		}
		time.Sleep(150 * time.Millisecond) // stay polite to rate limits
	}
}

// scanBlockCreate extracts the pump create mints from a getBlock response
// (transactionDetails: "full"). It accepts the wire shape ("transactions"
// at the top), the {"block": ...} wrapper and the raw JSON-RPC result
// ({"result": ...}) so fixture, client and wire paths all agree. Each
// transaction goes through scanTxCreate; transactions that mention another
// program or carry no CreateEvent contribute nothing.
func scanBlockCreate(raw json.RawMessage) []string {
	// Peel wrappers until the payload has a transactions array.
	for i := 0; i < 2; i++ {
		var wrap struct {
			Block  json.RawMessage `json:"block"`
			Result json.RawMessage `json:"result"`
		}
		if err := json.Unmarshal(raw, &wrap); err != nil {
			break
		}
		switch {
		case len(wrap.Block) > 0:
			raw = wrap.Block
		case len(wrap.Result) > 0:
			raw = wrap.Result
		default:
			i = 2
		}
	}
	var blk struct {
		Transactions []json.RawMessage `json:"transactions"`
	}
	if err := json.Unmarshal(raw, &blk); err != nil {
		return nil
	}
	var out []string
	for _, tx := range blk.Transactions {
		out = append(out, scanTxCreate(tx)...)
	}
	return out
}

// gtInstruction is one instruction in its JSON-RPC shape. The legacy wire
// shape carries the program id as a string; the modern one carries a
// programIdIndex into message.accountKeys and the instruction data as
// base58. Exactly one of the two program forms is present.
type gtInstruction struct {
	ProgramID      string  `json:"programId"`
	ProgramIDIndex *uint32 `json:"programIdIndex"`
	Data           string  `json:"data"`
}

// scanTxCreate extracts the pump create mints from one transaction object
// ({meta, transaction}), the union of two independent scans: the structured
// path (emit_cpi payloads on instructions whose program is the pump program,
// static and inner) and the log path (the strict invoke-stack walk of the
// "Program data:" lines). Mints are deduplicated and returned in scan
// order. A failed transaction (meta.err != null) contributes nothing.
func scanTxCreate(raw json.RawMessage) []string {
	var tx struct {
		Meta *struct {
			Err             *any     `json:"err"`
			LogMessages     []string `json:"logMessages"`
			LoadedAddresses *struct {
				Writable []string `json:"writable"`
				Readonly []string `json:"readonly"`
			} `json:"loadedAddresses"`
			InnerInstructions []struct {
				Instructions []gtInstruction `json:"instructions"`
			} `json:"innerInstructions"`
		} `json:"meta"`
		Transaction struct {
			Message struct {
				AccountKeys []string        `json:"accountKeys"`
				Instruct    []gtInstruction `json:"instructions"`
			} `json:"message"`
		} `json:"transaction"`
	}
	if err := json.Unmarshal(raw, &tx); err != nil {
		return nil
	}
	if tx.Meta == nil || tx.Meta.Err != nil {
		return nil
	}
	keys := tx.Transaction.Message.AccountKeys
	// v0 transactions resolve program ids from address lookup tables:
	// the index space continues into loadedAddresses, writable then readonly.
	if tx.Meta.LoadedAddresses != nil {
		keys = append(append([]string{}, keys...), tx.Meta.LoadedAddresses.Writable...)
		keys = append(keys, tx.Meta.LoadedAddresses.Readonly...)
	}
	var out []string
	seen := make(map[string]bool)
	add := func(mints []string) {
		for _, m := range mints {
			if !seen[m] {
				seen[m] = true
				out = append(out, m)
			}
		}
	}
	programOf := func(ix gtInstruction) string {
		if ix.ProgramID != "" {
			return ix.ProgramID
		}
		if ix.ProgramIDIndex != nil && int(*ix.ProgramIDIndex) < len(keys) {
			return keys[*ix.ProgramIDIndex]
		}
		return ""
	}
	scanIX := func(ix gtInstruction) {
		if programOf(ix) != pumpProgram || ix.Data == "" {
			return
		}
		raw, ok := base58Decode(ix.Data)
		if !ok {
			return
		}
		if mint, ok := decodeCpiCreateEvent(raw); ok {
			add([]string{mint})
		}
	}
	for _, ix := range tx.Transaction.Message.Instruct {
		scanIX(ix)
	}
	for _, grp := range tx.Meta.InnerInstructions {
		for _, ix := range grp.Instructions {
			scanIX(ix)
		}
	}
	add(scanCreateLogs(tx.Meta.LogMessages))
	return out
}

// rpcError is a JSON-RPC error with its numeric code, so the backfill can
// tell a skipped slot (block not available and friends) from a retryable
// one (server busy) from a fatal one.
type rpcError struct {
	Code    int
	Message string
}

func (e *rpcError) Error() string { return fmt.Sprintf("rpc error %d: %s", e.Code, e.Message) }

// rpcClientImpl is the real JSON-RPC client. Public endpoints answer; a
// dedicated endpoint is the production path (README).
type rpcClientImpl struct {
	httpURL string
}

func (c *rpcClientImpl) call(ctx context.Context, method string, params any, result any) error {
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  method,
		"params":  params,
	})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.httpURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests {
		return &rpcError{Code: http.StatusTooManyRequests, Message: "too many requests"}
	}
	var envelope struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&envelope); err != nil {
		return err
	}
	if envelope.Error != nil {
		return &rpcError{Code: envelope.Error.Code, Message: envelope.Error.Message}
	}
	return json.Unmarshal(envelope.Result, result)
}

// getBlockRetry reads one block, waiting out rate limits: an HTTP 429 or a
// retryable RPC error (-32004 block not yet available, -32005 node behind,
// -32014 status unavailable) or a transport error is retried with doubling
// waits (1 s, 2 s, 4 s, 8 s). A slot the node will never serve (-32001,
// -32007 skipped, -32009 pruned) returns at once. Public RPC rate-limits
// getBlock hard, and a 429 is not an unreadable slot.
func getBlockRetry(ctx context.Context, c rpcClient, slot uint64) (json.RawMessage, error) {
	wait := time.Second
	var err error
	for attempt := 0; attempt < 5; attempt++ {
		var raw json.RawMessage
		raw, err = c.GetBlock(ctx, slot)
		if err == nil {
			return raw, nil
		}
		var re *rpcError
		if errors.As(err, &re) {
			switch re.Code {
			case 429, -32004, -32005, -32014:
			default:
				return nil, err
			}
		}
		if attempt == 4 || !sleepCtx(ctx, wait) {
			break
		}
		wait *= 2
	}
	return nil, err
}

func (c *rpcClientImpl) GetSlot(ctx context.Context) (uint64, error) {
	var slot uint64
	if err := c.call(ctx, "getSlot", []any{map[string]any{"commitment": "confirmed"}}, &slot); err != nil {
		return 0, err
	}
	return slot, nil
}

func (c *rpcClientImpl) GetBlock(ctx context.Context, slot uint64) (json.RawMessage, error) {
	var result json.RawMessage
	// maxSupportedTransactionVersion 1: versioned transactions exist and
	// getBlock refuses slots holding them at version 0. rewards:false keeps
	// the response smaller; the race never reads rewards.
	params := []any{slot, map[string]any{
		"encoding":                       "json",
		"transactionDetails":             "full",
		"rewards":                        false,
		"maxSupportedTransactionVersion": 1,
	}}
	if err := c.call(ctx, "getBlock", params, &result); err != nil {
		return nil, err
	}
	return result, nil
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
