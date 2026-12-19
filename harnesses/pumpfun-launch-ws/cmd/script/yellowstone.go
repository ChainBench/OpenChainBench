package main

// Yellowstone gRPC (gRPC-geyser) ground truth source: pump.fun create
// events pushed as they land, without a getBlock scan per slot. The stream
// is the fast path; a slot watermark plus the same getBlock backfill as the
// log fallback covers the gaps (a dropped connection, a provider that
// throttles). Everything the structured scan needs is in the update
// itself: signatures, account keys, instruction data, inner instructions
// and logs.

import (
	"bytes"
	"context"
	"errors"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	pb "github.com/rpcpool/yellowstone-grpc/examples/golang/proto"
	grpccreds "google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
)

const (
	geyserIdleTimeout = 30 * time.Second // no update and no ping: reconnect
	geyserPingPeriod  = 10 * time.Second // client keepalive; providers kill idle streams
	backfillPerSlot   = 150 * time.Millisecond
	backfillBudget    = 90 * time.Second // per backfill pass
	backfillGiveUp    = 3                // consecutive incomplete passes before a loud skip
	backfillRetries   = 3
)

// pumpProgramRaw is pumpProgram as the 32 raw bytes the geyser proto
// carries account keys in: the structured path compares bytes, not base58
// strings. The constant is a valid address by construction, so a decode
// failure here is a build-time bug: fail at startup rather than silently
// never matching.
var pumpProgramRaw = func() []byte {
	b, ok := base58Decode(pumpProgram)
	if !ok || len(b) != 32 {
		panic("pumpfun-launch-ws: pumpProgram is not a 32-byte base58 address")
	}
	return b
}()

// mintDedupe remembers seen mints with a bounded memory. The book dedupes
// again per feed, so the bound is about this process's memory, not
// correctness: when full, the oldest half is dropped. The halving rebuild
// keeps Add amortised O(1) instead of walking the queue on every insert.
type mintDedupe struct {
	mu    sync.Mutex
	cap   int
	seen  map[string]bool
	queue []string
}

func newMintDedupe(cap int) *mintDedupe {
	return &mintDedupe{cap: cap, seen: make(map[string]bool, cap)}
}

// Add reports whether m is new, and remembers it.
func (d *mintDedupe) Add(m string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.seen[m] {
		return false
	}
	if len(d.queue) >= d.cap {
		half := len(d.queue) / 2
		if half == 0 {
			half = 1
		}
		for _, s := range d.queue[:half] {
			delete(d.seen, s)
		}
		d.queue = append(d.queue[:0], d.queue[half:]...)
	}
	d.queue = append(d.queue, m)
	d.seen[m] = true
	return true
}

// geyserAuth is the x-token credential the providers expect.
type geyserAuth struct{ token string }

func (g geyserAuth) GetRequestMetadata(ctx context.Context, uri ...string) (map[string]string, error) {
	return map[string]string{"x-token": g.token}, nil
}

func (g geyserAuth) RequireTransportSecurity() bool { return false }

// geyserSource is one gRPC ground truth run. The watermark (hwm) is the
// last slot fully covered by the stream or the backfill; it is advanced by
// two goroutines (the stream consumer and the backfill), hence atomic and
// compare-and-swap only ever forward.
type geyserSource struct {
	grpcURL   string
	grpcToken string
	client    rpcClient // getBlock/getSlot, overridable for tests
	gaps      gapSink   // race book gap recording; nil is fine
	seen      *mintDedupe
	hwm       atomic.Uint64
	gapFrom   time.Time // open gap window start; main goroutine only
}

func (gs *geyserSource) advanceHwm(slot uint64) {
	for {
		old := gs.hwm.Load()
		if slot <= old || gs.hwm.CompareAndSwap(old, slot) {
			return
		}
	}
}

func (gs *geyserSource) run(ctx context.Context, out chan<- gtLaunch) {
	defer close(out)
	if gs.seen == nil {
		gs.seen = newMintDedupe(200_000)
	}
	cc, err := gs.dial()
	if err != nil {
		log.Printf("ground truth: grpc dial: %v", err)
		return
	}
	defer cc.Close()

	// First connect: the watermark starts at the chain tip; history before
	// it is not the race's business.
	if tip, err := gs.client.GetSlot(ctx); err == nil {
		gs.hwm.Store(tip)
	} else if ctx.Err() == nil {
		log.Printf("ground truth: getSlot: %v", err)
	}

	gen := gs.startStream(ctx, cc)
	var bfDone chan struct{}        // closed when the current backfill finishes
	var bfCancel context.CancelFunc // cancel a running backfill
	for {
		select {
		case <-ctx.Done():
			gen.stop()
			if bfCancel != nil {
				bfCancel()
				<-bfDone
			}
			return
		case <-gen.idle.C:
			gen.stop() // recv exits, updates closes, drop path below takes over
		case <-gen.ping.C:
			if err := gen.stream.Send(&pb.SubscribeRequest{Ping: &pb.SubscribeRequestPing{}}); err != nil {
				gen.stop()
			}
		case u, ok := <-gen.updates:
			if !ok {
				// Stream dropped. Stop any backfill still running against
				// the old tip, open the gap window, then restart both: a
				// live stream for the slots after the restart, backfill for
				// the slots between. Overlap is harmless: mintDedupe drops
				// the duplicates.
				if bfCancel != nil {
					bfCancel()
					<-bfDone
					bfCancel, bfDone = nil, nil
				}
				gs.openGap()
				gen = gs.startStream(ctx, cc)
				bfCtx, cancel := context.WithCancel(ctx)
				bfDone = make(chan struct{})
				bfCancel = cancel
				go gs.backfillLoop(bfCtx, out, bfDone)
				continue
			}
			gen.idle.Reset(geyserIdleTimeout)
			gs.handleUpdate(ctx, u, out)
		case <-bfDone:
			// Backfill caught up (or gave up loudly): coverage restored.
			bfCancel, bfDone = nil, nil
			gs.closeGap()
		}
	}
}

// dial builds the client connection. NewClient dials lazily; the first
// Recv triggers it and surfaces the error through the stream error path.
// An https:// or http:// prefix decides TLS; a bare host:port is plaintext.
func (gs *geyserSource) dial() (*grpccreds.ClientConn, error) {
	target := gs.grpcURL
	opts := []grpccreds.DialOption{grpccreds.WithTransportCredentials(insecure.NewCredentials())}
	switch {
	case strings.HasPrefix(target, "https://"):
		target = strings.TrimPrefix(target, "https://")
		opts[0] = grpccreds.WithTransportCredentials(credentials.NewTLS(nil))
	case strings.HasPrefix(target, "http://"):
		target = strings.TrimPrefix(target, "http://")
	}
	if gs.grpcToken != "" {
		opts = append(opts, grpccreds.WithPerRPCCredentials(geyserAuth{token: gs.grpcToken}))
	}
	return grpccreds.NewClient(target, opts...)
}

// geyserStream is one stream generation: the server push channel plus the
// keepalive plumbing. The recv goroutine closes updates when the stream
// ends for any reason; the drop path treats a closed channel as the signal.
type geyserStream struct {
	stream  grpccreds.BidiStreamingClient[pb.SubscribeRequest, pb.SubscribeUpdate]
	updates chan *pb.SubscribeUpdate
	idle    *time.Timer
	ping    *time.Ticker
	cancel  context.CancelFunc
}

func (s *geyserStream) stop() {
	s.cancel()
	s.idle.Stop()
	s.ping.Stop()
}

// startStream opens one generation. A failure to subscribe yields a stream
// whose updates channel is already closed, so the caller's drop path
// handles it like any other disconnect.
func (gs *geyserSource) startStream(ctx context.Context, cc *grpccreds.ClientConn) *geyserStream {
	subCtx, cancel := context.WithCancel(ctx)
	gen := &geyserStream{
		updates: make(chan *pb.SubscribeUpdate, 256),
		idle:    time.NewTimer(geyserIdleTimeout),
		ping:    time.NewTicker(geyserPingPeriod),
		cancel:  cancel,
	}
	stream, err := pb.NewGeyserClient(cc).Subscribe(subCtx)
	if err == nil {
		err = stream.Send(&pb.SubscribeRequest{
			Transactions: map[string]*pb.SubscribeRequestFilterTransactions{
				"launches": {
					Vote:           ptrBool(false),
					Failed:         ptrBool(false),
					AccountInclude: []string{pumpProgram},
				},
			},
			Slots:      map[string]*pb.SubscribeRequestFilterSlots{"slots": {}},
			Commitment: pb.CommitmentLevel_CONFIRMED.Enum(),
		})
	}
	if err != nil {
		log.Printf("ground truth: grpc subscribe: %v", err)
		cancel()
		close(gen.updates)
		gen.idle.Stop()
		gen.ping.Stop()
		return gen
	}
	gen.stream = stream
	log.Printf("ground truth: grpc stream connected (%s)", gs.grpcURL)
	go func() {
		defer close(gen.updates)
		for {
			u, err := stream.Recv()
			if err != nil {
				return
			}
			select {
			case gen.updates <- u:
			case <-subCtx.Done():
				return
			}
		}
	}()
	return gen
}

// handleUpdate applies one stream update. Ordered-stream property: slot
// updates arrive in order and after every transaction of that slot, so a
// slot update moves the watermark only when its status is at least
// confirmed. Live transaction updates never move the watermark on their
// own: a tx can cross a slot boundary before its slot update lands.
func (gs *geyserSource) handleUpdate(ctx context.Context, u *pb.SubscribeUpdate, out chan<- gtLaunch) {
	if u.GetPing() != nil {
		return // server keepalive; the caller's idle reset already counted it
	}
	if s := u.GetSlot(); s != nil {
		if s.Status != pb.SlotStatus_SLOT_PROCESSED {
			gs.advanceHwm(s.Slot)
		}
		return
	}
	wrap := u.GetTransaction()
	if wrap == nil {
		return
	}
	for _, l := range scanGeyserTx(wrap.GetTransaction(), wrap.GetSlot(), gs.seen) {
		select {
		case out <- l:
		case <-ctx.Done():
			return
		}
	}
}

// scanGeyserTx is the pure scan: one stream transaction to the launches it
// carries. Votes and failed transactions (meta.err set) contribute nothing;
// the structured path checks the emit_cpi tag on every pump-program
// instruction, the log path runs the strict invoke-stack walk. gapFrom is
// zero: a live launch is the stream's own coverage.
func scanGeyserTx(info *pb.SubscribeUpdateTransactionInfo, slot uint64, seen *mintDedupe) []gtLaunch {
	if info.GetIsVote() {
		return nil
	}
	tx, meta := info.GetTransaction(), info.GetMeta()
	if tx == nil || meta == nil || meta.GetErr() != nil {
		return nil
	}
	var out []gtLaunch
	inTx := make(map[string]bool)
	// The proto carries the signature as raw bytes; the rest of the harness
	// speaks base58. One pump transaction per signature, so the first
	// signature is the launch's.
	sig := base58Encode(info.GetSignature())
	at := time.Now()
	add := func(m string) {
		if inTx[m] {
			return
		}
		inTx[m] = true
		if seen.Add(m) {
			out = append(out, gtLaunch{mint: m, signature: sig, slot: slot, at: at})
		}
	}
	// Structured path: the program id of an instruction is the raw account
	// key at its index. Address table lookups extend the index space past
	// the static keys: loaded writable addresses first, then loaded readonly,
	// the order the RPC documents.
	keys := tx.GetMessage().GetAccountKeys()
	if lw, lr := meta.GetLoadedWritableAddresses(), meta.GetLoadedReadonlyAddresses(); len(lw)+len(lr) > 0 {
		extended := make([][]byte, 0, len(keys)+len(lw)+len(lr))
		extended = append(extended, keys...)
		extended = append(extended, lw...)
		extended = append(extended, lr...)
		keys = extended
	}
	isPump := func(idx uint32) bool {
		return int(idx) < len(keys) && bytes.Equal(keys[idx], pumpProgramRaw)
	}
	for _, ix := range tx.GetMessage().GetInstructions() {
		if isPump(ix.GetProgramIdIndex()) {
			if mint, ok := decodeCpiCreateEvent(ix.GetData()); ok {
				add(mint)
			}
		}
	}
	for _, grp := range meta.GetInnerInstructions() {
		for _, ix := range grp.GetInstructions() {
			if isPump(ix.GetProgramIdIndex()) {
				if mint, ok := decodeCpiCreateEvent(ix.GetData()); ok {
					add(mint)
				}
			}
		}
	}
	// Log path.
	for _, m := range scanCreateLogs(meta.GetLogMessages()) {
		add(m)
	}
	return out
}

// openGap opens the ground truth gap window when a stream generation ends.
func (gs *geyserSource) openGap() {
	if gs.gapFrom.IsZero() {
		gs.gapFrom = time.Now()
		if gs.gaps != nil {
			gs.gaps.ObserveGap(gs.gapFrom, time.Time{})
		}
	}
}

// closeGap closes the open gap window: coverage is restored.
func (gs *geyserSource) closeGap() {
	if !gs.gapFrom.IsZero() {
		if gs.gaps != nil {
			gs.gaps.ObserveGapResolved(time.Now())
		}
		gs.gapFrom = time.Time{}
	}
}

// backfillLoop runs in its own goroutine while the replacement stream is
// live: it scans the slots between the watermark and the chain tip until
// two consecutive passes complete (the second closes the straddle window
// between the first pass's tip read and the stream's subscription point),
// or gives up loudly after backfillGiveUp incomplete passes. The watermark
// never moves past a slot that was not scanned or classified, so a give-up
// leaves an honest hole instead of fabricated coverage.
func (gs *geyserSource) backfillLoop(ctx context.Context, out chan<- gtLaunch, done chan<- struct{}) {
	defer close(done)
	gapFrom := gs.gapFrom // set by openGap before this goroutine started
	completeStreak, incompleteStreak := 0, 0
	for {
		if ctx.Err() != nil {
			return
		}
		tip, err := gs.client.GetSlot(ctx)
		if err != nil {
			log.Printf("ground truth: backfill getSlot: %v", err)
			if !sleepCtx(ctx, 2*time.Second) {
				return
			}
			continue
		}
		if gs.backfillPass(ctx, tip, gapFrom, out) {
			completeStreak++
			incompleteStreak = 0
			if completeStreak >= 2 {
				return
			}
		} else {
			incompleteStreak++
			completeStreak = 0
			if incompleteStreak >= backfillGiveUp {
				log.Printf("ground truth: backfill incomplete after %d attempts (hwm %d, tip %d), skipping the window", incompleteStreak, gs.hwm.Load(), tip)
				return
			}
			if !sleepCtx(ctx, time.Second) {
				return
			}
		}
	}
}

// backfillPass scans one slot per step from the watermark to tip. It
// re-reads the watermark every step: the live stream may have advanced it
// past slots the pass does not need to scan.
func (gs *geyserSource) backfillPass(ctx context.Context, tip uint64, gapFrom time.Time, out chan<- gtLaunch) bool {
	start := time.Now()
	for {
		slot := gs.hwm.Load() + 1
		if slot > tip {
			return true
		}
		if ctx.Err() != nil {
			return false
		}
		if time.Since(start) > backfillBudget {
			return false
		}
		if !gs.backfillRange(ctx, slot, gapFrom, out) {
			return false
		}
		if !sleepCtx(ctx, backfillPerSlot) {
			return false
		}
	}
}

// backfillRange scans one slot's getBlock and advances the watermark. It
// returns false on a fatal error or a cancelled context; the caller
// decides whether to retry the pass or give up. A permanently unavailable
// slot (-32001 and friends) advances the watermark: it will never be
// readable. A retryable slot that stays unreadable after backfillRetries
// attempts also advances, counted in slotsUnreadable, so one bad slot
// cannot stall the whole backfill.
func (gs *geyserSource) backfillRange(ctx context.Context, slot uint64, gapFrom time.Time, out chan<- gtLaunch) bool {
	for attempt := 0; attempt < backfillRetries; attempt++ {
		if ctx.Err() != nil {
			return false
		}
		raw, err := gs.client.GetBlock(ctx, slot)
		if err == nil {
			for _, m := range scanBlockCreate(raw) {
				if gs.seen.Add(m) {
					select {
					case out <- gtLaunch{mint: m, slot: slot, backfilled: true, at: time.Now(), gapFrom: gapFrom}:
					case <-ctx.Done():
						return false
					}
				}
			}
			gs.advanceHwm(slot)
			return true
		}
		var rpcErr *rpcError
		if !errors.As(err, &rpcErr) {
			if !sleepCtx(ctx, time.Second) {
				return false
			}
			continue // transport error: retry
		}
		switch rpcErr.Code {
		case -32001, -32007, -32009: // block not available / pruned / too old
			log.Printf("ground truth: slot %d unreadable (%d), skipping", slot, rpcErr.Code)
			gs.advanceHwm(slot)
			slotsUnreadable.Inc()
			return true
		case 429, -32004, -32005, -32014: // rate limited / internal error / server busy / retryable
			if !sleepCtx(ctx, time.Second) {
				return false
			}
			continue
		default:
			log.Printf("ground truth: getBlock %d: %v", slot, err)
			return false // fatal: not a slot problem
		}
	}
	log.Printf("ground truth: slot %d unreadable after %d attempts, skipping", slot, backfillRetries)
	gs.advanceHwm(slot)
	slotsUnreadable.Inc()
	return true
}

func ptrBool(b bool) *bool { return &b }
