package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"testing"
	"time"

	pb "github.com/rpcpool/yellowstone-grpc/examples/golang/proto"
)

// fixtureCreateB64 is the CreateEvent payload of the synthetic fixture:
// discriminator, name "pumpkin", symbol "PKC", uri, then the 32-byte mint
// that base58-encodes to fixtureMint.
const fixtureCreateB64 = "G3KpTd7rY3YHAAAAcHVtcGtpbgMAAABQS0MaAAAAaHR0cHM6Ly9hcndlYXZlLm5ldC9hYmMxMjMAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHwAAAAAAAAAAAAAAAAAAAAA="

// cpiData builds the structured-path payload of a pump event emitted
// through a CPI: the emit_cpi tag, then the CreateEvent payload.
func cpiData(t *testing.T) []byte {
	t.Helper()
	raw, err := base64.StdEncoding.DecodeString(fixtureCreateB64)
	if err != nil {
		t.Fatal(err)
	}
	return append(append([]byte{}, emitCpiTag...), raw...)
}

// testSig stands in for a transaction signature: the proto carries
// signatures as raw bytes, the scan must base58-encode them.
var testSig = bytes.Repeat([]byte{0x5a}, 64)

func pumpInfo(data []byte) *pb.SubscribeUpdateTransactionInfo {
	return &pb.SubscribeUpdateTransactionInfo{
		Signature: testSig,
		Transaction: &pb.Transaction{
			Signatures: [][]byte{testSig},
			Message: &pb.Message{
				// Account keys are raw bytes, not base58 strings: the system
				// program is 32 zero bytes, then the pump program's raw id.
				AccountKeys:  [][]byte{make([]byte, 32), pumpProgramRaw},
				Instructions: []*pb.CompiledInstruction{{ProgramIdIndex: 1, Data: data}},
			},
		},
		Meta: &pb.TransactionStatusMeta{},
	}
}

// The structured path finds the create on a pump-program instruction and
// base58-encodes the raw signature.
func TestScanGeyserTxStructured(t *testing.T) {
	seen := newMintDedupe(16)
	got := scanGeyserTx(pumpInfo(cpiData(t)), 42, seen)
	if len(got) != 1 || got[0].mint != fixtureMint || got[0].slot != 42 || got[0].signature != base58Encode(testSig) {
		t.Errorf("scanGeyserTx = %+v, want one launch of %s at slot 42", got, fixtureMint)
	}
}

// A real mainnet launch (testdata/real/create_cpi_1.json) converted to
// proto shape, with the log messages removed: the create event rides an
// inner instruction CPI'd to the pump program, so only the structured
// path can see it. This pins the raw-bytes contract end to end: account
// keys and signature arrive as bytes, the scan matches bytes and
// base58-encodes the signature.
func TestScanGeyserTxRealFixture(t *testing.T) {
	raw, err := os.ReadFile("testdata/real/create_cpi_1.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx struct {
		Signature string `json:"signature"`
		Mint      string `json:"mint"`
		Slot      uint64 `json:"slot"`
		Result    struct {
			Transaction struct {
				Message struct {
					AccountKeys  []string `json:"accountKeys"`
					Instructions []struct {
						ProgramIdIndex uint32 `json:"programIdIndex"`
						Data           string `json:"data"`
					} `json:"instructions"`
				} `json:"message"`
			} `json:"transaction"`
			Meta struct {
				InnerInstructions []struct {
					Instructions []struct {
						ProgramIdIndex uint32 `json:"programIdIndex"`
						Data           string `json:"data"`
					} `json:"instructions"`
				} `json:"innerInstructions"`
			} `json:"meta"`
		} `json:"result"`
	}
	if err := json.Unmarshal(raw, &fx); err != nil {
		t.Fatal(err)
	}
	dec := func(s string) []byte {
		b, ok := base58Decode(s)
		if !ok {
			t.Fatalf("bad base58 %q", s)
		}
		return b
	}
	info := &pb.SubscribeUpdateTransactionInfo{}
	sig, ok := base58Decode(fx.Signature)
	if !ok {
		t.Fatal("bad signature base58")
	}
	info.Signature = sig
	info.Transaction = &pb.Transaction{}
	info.Transaction.Message = &pb.Message{}
	for _, k := range fx.Result.Transaction.Message.AccountKeys {
		info.Transaction.Message.AccountKeys = append(info.Transaction.Message.AccountKeys, dec(k))
	}
	for _, ix := range fx.Result.Transaction.Message.Instructions {
		info.Transaction.Message.Instructions = append(info.Transaction.Message.Instructions,
			&pb.CompiledInstruction{ProgramIdIndex: ix.ProgramIdIndex, Data: dec(ix.Data)})
	}
	var inners []*pb.InnerInstructions
	for _, grp := range fx.Result.Meta.InnerInstructions {
		inner := &pb.InnerInstructions{}
		for _, ix := range grp.Instructions {
			inner.Instructions = append(inner.Instructions,
				&pb.InnerInstruction{ProgramIdIndex: ix.ProgramIdIndex, Data: dec(ix.Data)})
		}
		inners = append(inners, inner)
	}
	// LogMessages deliberately absent: the structured path alone must find
	// the launch.
	info.Meta = &pb.TransactionStatusMeta{InnerInstructions: inners}

	got := scanGeyserTx(info, fx.Slot, newMintDedupe(16))
	if len(got) != 1 || got[0].mint != fx.Mint || got[0].slot != fx.Slot {
		t.Errorf("scanGeyserTx = %+v, want one launch of %s at slot %d", got, fx.Mint, fx.Slot)
	} else if got[0].signature != fx.Signature {
		t.Errorf("signature = %q, want %q", got[0].signature, fx.Signature)
	}
}

// Inner instructions carry the CPI-emitted event; the structured path
// checks them with the same rule.
func TestScanGeyserTxInner(t *testing.T) {
	info := pumpInfo(nil)
	info.Meta.InnerInstructions = []*pb.InnerInstructions{{
		Instructions: []*pb.InnerInstruction{{ProgramIdIndex: 1, Data: cpiData(t)}},
	}}
	seen := newMintDedupe(16)
	got := scanGeyserTx(info, 7, seen)
	if len(got) != 1 || got[0].mint != fixtureMint {
		t.Errorf("scanGeyserTx = %+v, want one launch of %s", got, fixtureMint)
	}
}

// The log path runs on the same update when the structured payload is
// absent.
func TestScanGeyserTxLogs(t *testing.T) {
	info := pumpInfo(nil)
	info.Meta.LogMessages = []string{
		"Program " + pumpProgram + " invoke [1]",
		"Program data: " + fixtureCreateB64,
		"Program " + pumpProgram + " success",
	}
	seen := newMintDedupe(16)
	got := scanGeyserTx(info, 9, seen)
	if len(got) != 1 || got[0].mint != fixtureMint {
		t.Errorf("scanGeyserTx = %+v, want one launch of %s", got, fixtureMint)
	}
}

// Structured and log path agreeing on one mint must not double-report.
func TestScanGeyserTxDedupeInTx(t *testing.T) {
	info := pumpInfo(cpiData(t))
	info.Meta.LogMessages = []string{
		"Program " + pumpProgram + " invoke [1]",
		"Program data: " + fixtureCreateB64,
		"Program " + pumpProgram + " success",
	}
	seen := newMintDedupe(16)
	if got := scanGeyserTx(info, 9, seen); len(got) != 1 {
		t.Errorf("scanGeyserTx = %+v, want exactly one launch", got)
	}
	// A second update carrying the same mint (backfill overlap) is dropped.
	if got := scanGeyserTx(pumpInfo(cpiData(t)), 9, seen); len(got) != 0 {
		t.Errorf("duplicate mint reported: %+v", got)
	}
}

func TestScanGeyserTxSkips(t *testing.T) {
	seen := newMintDedupe(16)
	// Vote.
	vote := pumpInfo(cpiData(t))
	vote.IsVote = true
	if got := scanGeyserTx(vote, 1, seen); len(got) != 0 {
		t.Errorf("vote produced %+v", got)
	}
	// Failed transaction.
	failed := pumpInfo(cpiData(t))
	failed.Meta.Err = &pb.TransactionError{Err: []byte{1}}
	if got := scanGeyserTx(failed, 1, seen); len(got) != 0 {
		t.Errorf("failed tx produced %+v", got)
	}
	// Missing transaction or meta.
	if got := scanGeyserTx(&pb.SubscribeUpdateTransactionInfo{}, 1, seen); len(got) != 0 {
		t.Errorf("empty info produced %+v", got)
	}
	// Buy discriminator on a pump instruction is not a create.
	buy, err := base64.StdEncoding.DecodeString("bddb7fd34ee661eeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
	if err != nil {
		t.Fatal(err)
	}
	if got := scanGeyserTx(pumpInfo(buy), 1, seen); len(got) != 0 {
		t.Errorf("buy disc produced %+v", got)
	}
	// Tagged payload on another program's instruction is not a create.
	tokenProg, ok := base58Decode("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
	if !ok {
		t.Fatal("bad token program base58")
	}
	other := pumpInfo(cpiData(t))
	other.Transaction.Message.AccountKeys[1] = tokenProg
	if got := scanGeyserTx(other, 1, seen); len(got) != 0 {
		t.Errorf("non-pump instruction produced %+v", got)
	}
}

// Version-0 transactions reference address table accounts past the static
// keys: loaded writable addresses first, then loaded readonly, the order
// the RPC documents. An instruction whose program id index lands in either
// loaded list must still match the pump program.
func TestScanGeyserTxLoadedAddresses(t *testing.T) {
	// Pump program among the loaded writable addresses.
	w := pumpInfo(cpiData(t))
	w.Transaction.Message.AccountKeys = [][]byte{make([]byte, 32)}
	w.Meta.LoadedWritableAddresses = [][]byte{pumpProgramRaw}
	if got := scanGeyserTx(w, 3, newMintDedupe(16)); len(got) != 1 || got[0].mint != fixtureMint {
		t.Errorf("loaded writable: scanGeyserTx = %+v, want one launch of %s", got, fixtureMint)
	}
	// Pump program among the loaded readonly addresses: index 0 is the
	// static key, index 1 the first loaded writable, index 2 the first
	// loaded readonly.
	r := pumpInfo(cpiData(t))
	r.Transaction.Message.AccountKeys = [][]byte{make([]byte, 32)}
	r.Meta.LoadedWritableAddresses = [][]byte{make([]byte, 32)}
	r.Meta.LoadedReadonlyAddresses = [][]byte{pumpProgramRaw}
	r.Transaction.Message.Instructions[0].ProgramIdIndex = 2
	if got := scanGeyserTx(r, 4, newMintDedupe(16)); len(got) != 1 || got[0].mint != fixtureMint {
		t.Errorf("loaded readonly: scanGeyserTx = %+v, want one launch of %s", got, fixtureMint)
	}
}

// handleUpdate routes one stream update: pings and slot updates move no
// launches; a confirmed slot moves the watermark; a transaction update is
// scanned. Processed slots do not move it (the race measures confirmed
// coverage).
func TestHandleUpdate(t *testing.T) {
	gs := &geyserSource{seen: newMintDedupe(16)}
	ctx := context.Background()
	out := make(chan gtLaunch, 4)

	gs.handleUpdate(ctx, &pb.SubscribeUpdate{
		UpdateOneof: &pb.SubscribeUpdate_Ping{Ping: &pb.SubscribeUpdatePing{}},
	}, out)
	if len(out) != 0 || gs.hwm.Load() != 0 {
		t.Error("ping should be ignored")
	}

	gs.handleUpdate(ctx, &pb.SubscribeUpdate{
		UpdateOneof: &pb.SubscribeUpdate_Slot{Slot: &pb.SubscribeUpdateSlot{Slot: 50, Status: pb.SlotStatus_SLOT_PROCESSED}},
	}, out)
	if gs.hwm.Load() != 0 {
		t.Errorf("processed slot moved watermark to %d", gs.hwm.Load())
	}

	gs.handleUpdate(ctx, &pb.SubscribeUpdate{
		UpdateOneof: &pb.SubscribeUpdate_Slot{Slot: &pb.SubscribeUpdateSlot{Slot: 51, Status: pb.SlotStatus_SLOT_CONFIRMED}},
	}, out)
	if gs.hwm.Load() != 51 {
		t.Errorf("confirmed slot: hwm = %d, want 51", gs.hwm.Load())
	}
	// Backwards slot updates never move the watermark back.
	gs.handleUpdate(ctx, &pb.SubscribeUpdate{
		UpdateOneof: &pb.SubscribeUpdate_Slot{Slot: &pb.SubscribeUpdateSlot{Slot: 40, Status: pb.SlotStatus_SLOT_FINALIZED}},
	}, out)
	if gs.hwm.Load() != 51 {
		t.Errorf("backward slot moved watermark to %d", gs.hwm.Load())
	}

	gs.handleUpdate(ctx, &pb.SubscribeUpdate{
		UpdateOneof: &pb.SubscribeUpdate_Transaction{Transaction: &pb.SubscribeUpdateTransaction{
			Slot:        52,
			Transaction: pumpInfo(cpiData(t)),
		}},
	}, out)
	select {
	case l := <-out:
		if l.mint != fixtureMint || l.slot != 52 {
			t.Errorf("launch = %+v, want %s at slot 52", l, fixtureMint)
		}
	case <-time.After(time.Second):
		t.Error("no launch emitted")
	}
}

// mintDedupe bounds memory: past the cap the oldest half is dropped and
// those mints read as new again. The book dedupes per feed, so a forgotten
// mint only risks a duplicate ground truth row, never a wrong score.
func TestMintDedupe(t *testing.T) {
	d := newMintDedupe(4)
	for _, m := range []string{"a", "b", "c", "d"} {
		if !d.Add(m) {
			t.Errorf("Add(%s) first time = false, want true", m)
		}
	}
	if d.Add("a") {
		t.Error("duplicate Add(a) = true, want false")
	}
	if !d.Add("e") {
		t.Error("Add(e) = false, want true")
	}
	// The rebuild dropped a and b; c and d survive.
	if !d.Add("a") {
		t.Error("evicted Add(a) = false, want true")
	}
	if d.Add("c") {
		t.Error("Add(c) = true, want false")
	}
	if len(d.queue) > 4 {
		t.Errorf("queue len = %d, want <= 4", len(d.queue))
	}

	// Cap 1 must not divide by zero or drop everything.
	d1 := newMintDedupe(1)
	d1.Add("x")
	d1.Add("y")
	if !d1.Add("x") {
		t.Error("cap 1: evicted Add(x) = false, want true")
	}
	if len(d1.queue) != 1 {
		t.Errorf("cap 1: queue len = %d, want 1", len(d1.queue))
	}
}
