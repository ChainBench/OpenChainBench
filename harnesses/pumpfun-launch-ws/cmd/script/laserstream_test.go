package main

import (
	"context"
	"net"
	"testing"
	"time"

	pb "github.com/rpcpool/yellowstone-grpc/examples/golang/proto"
	grpccreds "google.golang.org/grpc"
)

// fakeGeyserServer is the minimum Geyser service the baseline needs: it
// captures the one subscription request, sends a preset list of updates,
// and keeps the stream open until the client hangs up.
type fakeGeyserServer struct {
	pb.UnimplementedGeyserServer

	updates []*pb.SubscribeUpdate
	gotReq  chan *pb.SubscribeRequest
}

func (s *fakeGeyserServer) Subscribe(stream grpccreds.BidiStreamingServer[pb.SubscribeRequest, pb.SubscribeUpdate]) error {
	req, err := stream.Recv()
	if err != nil {
		return err
	}
	s.gotReq <- req
	for _, u := range s.updates {
		if err := stream.Send(u); err != nil {
			return err
		}
	}
	// Stay open so the client sees no session end; the test tears the
	// context down and this returns with it.
	<-stream.Context().Done()
	return nil
}

// A fixture launch transaction as the geyser stream would deliver it.
func laserStreamFixtureUpdate(t *testing.T, slot uint64) *pb.SubscribeUpdate {
	return &pb.SubscribeUpdate{
		UpdateOneof: &pb.SubscribeUpdate_Transaction{
			Transaction: &pb.SubscribeUpdateTransaction{
				Transaction: pumpInfo(cpiData(t)),
				Slot:        slot,
			},
		},
	}
}

// The baseline must stamp the harness clock at frame receipt, filter the
// pump program at PROCESSED commitment with no slot filter, ignore
// keepalives and slot frames, and dedupe a replayed transaction.
func TestLaserStreamBaselineArrival(t *testing.T) {
	srv := &fakeGeyserServer{
		gotReq: make(chan *pb.SubscribeRequest, 1),
		updates: []*pb.SubscribeUpdate{
			{UpdateOneof: &pb.SubscribeUpdate_Ping{Ping: &pb.SubscribeUpdatePing{}}},
			{UpdateOneof: &pb.SubscribeUpdate_Slot{Slot: &pb.SubscribeUpdateSlot{
				Slot: 41, Status: pb.SlotStatus_SLOT_PROCESSED,
			}}},
			laserStreamFixtureUpdate(t, 42),
			laserStreamFixtureUpdate(t, 42), // same tx replayed: must not double
		},
	}
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	grpcSrv := grpccreds.NewServer()
	pb.RegisterGeyserServer(grpcSrv, srv)
	go grpcSrv.Serve(lis)
	t.Cleanup(func() { grpcSrv.Stop() })

	cfg := config{laserstreamURL: "http://" + lis.Addr().String()}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	key := feedKey{provider: laserstreamProvider, commitment: laserstreamCommitment}
	book := NewRaceBook([]feedKey{key}, time.Now)
	out := make(chan arrival, 8)
	done := make(chan struct{})
	go func() { defer close(done); startLaserStream(ctx, cfg, book, out) }()
	t.Cleanup(func() { cancel(); <-done })

	var a arrival
	select {
	case a = <-out:
	case <-time.After(5 * time.Second):
		t.Fatal("no arrival from the laserstream baseline")
	}
	if a.key != key {
		t.Errorf("arrival key = %s, want %s", a.key, key)
	}
	if a.mint != fixtureMint {
		t.Errorf("mint = %s, want %s", a.mint, fixtureMint)
	}
	if a.sig != base58Encode(testSig) {
		t.Errorf("sig = %s, want base58 of the fixture signature", a.sig)
	}
	if a.replayed {
		t.Error("live arrival marked replayed")
	}
	if a.at.IsZero() {
		t.Error("arrival timestamp is zero")
	}

	// No second arrival: the replayed frame must dedupe, and the ping and
	// slot frames must not produce any.
	select {
	case extra := <-out:
		t.Fatalf("unexpected second arrival: %+v", extra)
	case <-time.After(500 * time.Millisecond):
	}

	// The subscription request shape: PROCESSED commitment, the launches
	// filter on the pump program, votes and failed txs out, no slot filter.
	select {
	case req := <-srv.gotReq:
		if req.GetCommitment() != pb.CommitmentLevel_PROCESSED {
			t.Errorf("commitment = %v, want PROCESSED", req.GetCommitment())
		}
		f := req.GetTransactions()["launches"]
		if f == nil {
			t.Fatal("no launches filter in the subscription")
		}
		if f.GetVote() {
			t.Error("vote filter set, want false")
		}
		if f.GetFailed() {
			t.Error("failed filter set, want false")
		}
		inc := f.GetAccountInclude()
		if len(inc) != 1 || inc[0] != pumpProgram {
			t.Errorf("accountInclude = %v, want [%s]", inc, pumpProgram)
		}
		if len(req.GetSlots()) != 0 {
			t.Error("baseline must not subscribe to slot frames")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("subscription request never reached the server")
	}
}

// A dial that never lands must not open a disconnect window and must keep
// retrying: the runner logs and backs off without touching the book.
func TestLaserStreamDialFailureNoWindow(t *testing.T) {
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	addr := lis.Addr().String()
	lis.Close() // nothing listening: every dial fails fast

	cfg := config{laserstreamURL: "http://" + addr}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	key := feedKey{provider: laserstreamProvider, commitment: laserstreamCommitment}
	book := NewRaceBook([]feedKey{key}, time.Now)
	out := make(chan arrival, 1)
	done := make(chan struct{})
	go func() { defer close(done); startLaserStream(ctx, cfg, book, out) }()

	// Give it a few retries' worth of time, then stop it: the window must
	// still be closed (never opened).
	time.Sleep(300 * time.Millisecond)
	cancel()
	<-done

	if len(book.down[key]) != 0 {
		t.Errorf("dial failures opened a disconnect window: %v", book.down[key])
	}
}
