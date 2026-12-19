package main

// Helius LaserStream baseline: a second Yellowstone subscription run as a
// feed row, at PROCESSED commitment. LaserStream is wire-compatible with
// the open Yellowstone gRPC protocol (helius.dev/docs/laserstream), the
// same protocol the ground truth rides, so this row is a raw baseline:
// one clean gRPC subscription measured beside the providers' own feeds.
// The spec marks it unranked: one protocol ranked against itself would be
// a tautology, and the row exists to show what the wire itself delivers.
//
// Not a WebSocket, so not a feedSpec: the runner mirrors feedRunner's
// accounting (dial failures carry no window, session ends open one,
// reconnects close it) on the same metrics and the same race book.

import (
	"context"
	"errors"
	"fmt"
	"log"
	"time"

	pb "github.com/rpcpool/yellowstone-grpc/examples/golang/proto"
	grpccreds "google.golang.org/grpc"
	"google.golang.org/grpc/connectivity"
)

const (
	laserstreamProvider   = "helius-laserstream"
	laserstreamCommitment = "processed"
)

func startLaserStream(ctx context.Context, cfg config, book *RaceBook, out chan<- arrival) {
	k := feedKey{provider: laserstreamProvider, commitment: laserstreamCommitment}
	// The dedupe set lives across sessions: a reconnect replays slots and
	// the book would otherwise count them twice.
	seen := newMintDedupe(200_000)
	backoff := time.Second
	var downFrom time.Time // zero while the feed is up
	for {
		if ctx.Err() != nil {
			return
		}
		cc, err := laserStreamDial(ctx, cfg)
		if err != nil {
			// Same rule as the feeds: a connection that never came up has
			// no window to close, it simply misses.
			log.Printf("%s: grpc dial: %v", k, err)
			if !sleepCtx(ctx, backoffWithJitter(backoff)) {
				return
			}
			backoff = nextBackoff(backoff)
			continue
		}
		backoff = time.Second
		if !downFrom.IsZero() {
			feedReconnects.WithLabelValues(k.String()).Inc()
			book.ObserveReconnect(k, time.Now())
			feedDisconnectedSeconds.WithLabelValues(k.String()).Add(time.Since(downFrom).Seconds())
			downFrom = time.Time{}
		}
		feedHealth.WithLabelValues(k.String()).Set(1)

		sessionErr := laserStreamSession(ctx, cc, k, seen, out)
		cc.Close()
		if ctx.Err() != nil {
			return
		}
		if sessionErr != nil {
			log.Printf("%s: connection ended: %v", k, sessionErr)
		}
		// Open the disconnect window: the race book excludes launches that
		// became reportable while the baseline was down.
		downFrom = time.Now()
		book.ObserveDisconnect(k, downFrom)
		feedHealth.WithLabelValues(k.String()).Set(0)
		if !sleepCtx(ctx, backoffWithJitter(backoff)) {
			return
		}
		backoff = nextBackoff(backoff)
	}
}

// laserStreamDial reuses the ground truth's dial: same URL shapes (https://
// TLS, http:// and bare host:port plaintext) and the same x-token
// credential when a key is set. NewClient dials lazily, so force the
// connection here: a feed row counts as up only once it is actually up,
// and an unreachable endpoint must fail as a dial miss, not mid-session
// with a disconnect window opened over it.
func laserStreamDial(ctx context.Context, cfg config) (*grpccreds.ClientConn, error) {
	gs := &geyserSource{grpcURL: cfg.laserstreamURL, grpcToken: cfg.laserstreamKey}
	cc, err := gs.dial()
	if err != nil {
		return nil, err
	}
	cc.Connect()
	deadline := time.Now().Add(10 * time.Second)
	for {
		st := cc.GetState()
		switch st {
		case connectivity.Ready:
			return cc, nil
		case connectivity.TransientFailure, connectivity.Shutdown:
			cc.Close()
			return nil, fmt.Errorf("connect: %v", st)
		}
		if time.Now().After(deadline) {
			cc.Close()
			return nil, errors.New("connect: not ready within 10s")
		}
		waitCtx, cancel := context.WithTimeout(ctx, time.Until(deadline))
		changed := cc.WaitForStateChange(waitCtx, st)
		cancel()
		if !changed {
			cc.Close()
			return nil, ctx.Err()
		}
	}
}

// laserStreamSession runs one subscription until it ends. It returns nil
// only when the context was cancelled; every other end is an error the
// caller accounts for as a disconnect.
func laserStreamSession(ctx context.Context, cc *grpccreds.ClientConn, k feedKey, seen *mintDedupe, out chan<- arrival) error {
	subCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	stream, err := pb.NewGeyserClient(cc).Subscribe(subCtx)
	if err != nil {
		return err
	}
	// PROCESSED commitment, the class the processed rows request. No Slots
	// filter: the baseline only needs transactions.
	if err := stream.Send(&pb.SubscribeRequest{
		Transactions: map[string]*pb.SubscribeRequestFilterTransactions{
			"launches": {
				Vote:           ptrBool(false),
				Failed:         ptrBool(false),
				AccountInclude: []string{pumpProgram},
			},
		},
		Commitment: pb.CommitmentLevel_PROCESSED.Enum(),
	}); err != nil {
		return err
	}
	log.Printf("%s: grpc stream connected (%s)", k, cc.Target())

	updates := make(chan *pb.SubscribeUpdate, 256)
	go func() {
		defer close(updates)
		for {
			u, err := stream.Recv()
			if err != nil {
				return
			}
			select {
			case updates <- u:
			case <-subCtx.Done():
				return
			}
		}
	}()

	idle := time.NewTimer(geyserIdleTimeout)
	defer idle.Stop()
	ping := time.NewTicker(geyserPingPeriod)
	defer ping.Stop()

	for {
		select {
		case <-subCtx.Done():
			return ctx.Err()
		case <-ping.C:
			if err := stream.Send(&pb.SubscribeRequest{Ping: &pb.SubscribeRequestPing{}}); err != nil {
				return err
			}
		case u, ok := <-updates:
			if !ok {
				return errors.New("stream ended")
			}
			idle.Reset(geyserIdleTimeout)
			if u.GetPing() != nil || u.GetTransaction() == nil {
				// Server keepalive and slot watermarks are the ground
				// truth's business; the baseline only wants transactions.
				continue
			}
			// Stamp the arrival the moment the frame lands, before any
			// decoding: the feeds are scored on the harness clock from
			// the same instant.
			at := time.Now()
			wrap := u.GetTransaction()
			for _, l := range scanGeyserTx(wrap.GetTransaction(), wrap.GetSlot(), seen) {
				select {
				case out <- arrival{key: k, mint: l.mint, at: at, sig: l.signature}:
				case <-subCtx.Done():
					return ctx.Err()
				}
			}
		case <-idle.C:
			cancel() // recv exits, the updates channel closes
			return errors.New("idle: no update within " + geyserIdleTimeout.String())
		}
	}
}
