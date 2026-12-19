package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"
)

// The getBlock fixture holds three transactions: a pump.fun create (the
// only launch), a transaction from another program whose "Program data:"
// line is not a CreateEvent, and a failed transaction that mentions the
// pump program. scanBlockCreate must return exactly the one mint.
func TestScanBlockCreate(t *testing.T) {
	raw, err := os.ReadFile("testdata/getblock.json")
	if err != nil {
		t.Fatal(err)
	}
	mints := scanBlockCreate(raw)
	if len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("scanBlockCreate = %v, want [%s]", mints, fixtureMint)
	}
}

// The same block wrapped in the JSON-RPC {"block": ...} shape must decode
// identically, so the fixture path and the wire path agree.
func TestScanBlockCreateWrapped(t *testing.T) {
	raw, err := os.ReadFile("testdata/getblock.json")
	if err != nil {
		t.Fatal(err)
	}
	wrapped, err := json.Marshal(map[string]any{"block": json.RawMessage(raw)})
	if err != nil {
		t.Fatal(err)
	}
	mints := scanBlockCreate(wrapped)
	if len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("wrapped scanBlockCreate = %v, want [%s]", mints, fixtureMint)
	}
}

// A logsSubscribe notification with err != null is not a launch, whatever
// its logs carry. Wire shape: params.result.value.{signature,err,logs}.
func TestGTNotificationErrSkipped(t *testing.T) {
	var n gtNotification
	if err := json.Unmarshal([]byte(`{
		"method": "logsNotification",
		"params": {"result": {
			"context": {"slot": 123},
			"value": {
				"signature": "abc",
				"err": {"InstructionError": [0, {"Custom": 1}]},
				"logs": ["Program data: G3KpTd7rY3YHAAAAcHVtcGtpbgMAAABQS0MaAAAAaHR0cHM6Ly9hcndlYXZlLm5ldC9hYmMxMjMAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHwAAAAAAAAAAAAAAAAAAAAA="]
			}
		}}
	}`), &n); err != nil {
		t.Fatal(err)
	}
	if mints := gtLaunches(&n); len(mints) != 0 {
		t.Errorf("failed transaction produced mints %v, want none", mints)
	}
}

// A successful notification yields its CreateEvent mint.
func TestGTNotificationSuccess(t *testing.T) {
	var n gtNotification
	if err := json.Unmarshal([]byte(`{
		"method": "logsNotification",
		"params": {"result": {
			"context": {"slot": 124},
			"value": {
				"signature": "abc",
				"err": null,
				"logs": ["Program 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P invoke [1]", "Program data: G3KpTd7rY3YHAAAAcHVtcGtpbgMAAABQS0MaAAAAaHR0cHM6Ly9hcndlYXZlLm5ldC9hYmMxMjMAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHwAAAAAAAAAAAAAAAAAAAAA=", "Program 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P success"]
			}
		}}
	}`), &n); err != nil {
		t.Fatal(err)
	}
	mints := gtLaunches(&n)
	if len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("mints = %v, want [%s]", mints, fixtureMint)
	}
}

// The real captures are getTransaction responses: {signature, mint, slot,
// result:{meta, transaction}}. Each must yield exactly its own mint
// through the union of the structured and log paths, nothing else.
func TestRealFixtureCreates(t *testing.T) {
	cases := []struct{ file, mint string }{
		{"testdata/real/create_toplevel_1.json", "D9aHbffUuqTccNPPFbJoCGrhUgizfPWsWAxJ8juWpump"},
		{"testdata/real/create_toplevel_2.json", "BzXko4z13MhAsrFb8ymfbe9CHLTWMDEmNAQoYLn4pump"},
		{"testdata/real/create_cpi_1.json", "9QeJFFvsTsYByMLTPBTsNAgv99nhtgQ1iALyY81Epump"},
	}
	for _, c := range cases {
		raw, err := os.ReadFile(c.file)
		if err != nil {
			t.Fatal(err)
		}
		var cap struct {
			Result json.RawMessage `json:"result"`
		}
		if err := json.Unmarshal(raw, &cap); err != nil {
			t.Fatal(err)
		}
		mints := scanTxCreate(cap.Result)
		if len(mints) != 1 || mints[0] != c.mint {
			t.Errorf("%s: scanTxCreate = %v, want [%s]", c.file, mints, c.mint)
		}

		// Structured-only: strip the logs and the emit-tagged instruction
		// data must still yield the mint. This pins the emit tag to real
		// captures; a wrong tag would leave only the log path carrying.
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatal(err)
		}
		res, ok := doc["result"].(map[string]any)
		if !ok {
			t.Fatalf("%s: result is not an object", c.file)
		}
		meta, ok := res["meta"].(map[string]any)
		if !ok {
			t.Fatalf("%s: meta is not an object", c.file)
		}
		delete(meta, "logMessages")
		stripped, err := json.Marshal(res)
		if err != nil {
			t.Fatal(err)
		}
		mints = scanTxCreate(stripped)
		if len(mints) != 1 || mints[0] != c.mint {
			t.Errorf("%s: structured-only scanTxCreate = %v, want [%s]", c.file, mints, c.mint)
		}
	}
}

// The trimmed getBlock capture ({"result": {"transactions": [...]}}) must
// find the one create among its transactions.
func TestRealTrimmedGetBlock(t *testing.T) {
	raw, err := os.ReadFile("testdata/real/getblock_483535138_trimmed.json")
	if err != nil {
		t.Fatal(err)
	}
	mints := scanBlockCreate(raw)
	if len(mints) != 1 || mints[0] != "9QeJFFvsTsYByMLTPBTsNAgv99nhtgQ1iALyY81Epump" {
		t.Errorf("scanBlockCreate = %v, want exactly the trimmed capture's mint", mints)
	}
}

// The structured path of scanTxCreate: programIdIndex into accountKeys or
// a legacy programId string, base58 instruction data carrying the emit tag.
func TestScanTxCreateStructured(t *testing.T) {
	tagged := base58Encode(cpiData(t))
	buyB64 := base64.StdEncoding.EncodeToString(func() []byte {
		b, _ := base64.StdEncoding.DecodeString("bddb7fd34ee661eeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
		return b
	}())

	build := func(instructions []map[string]any, meta map[string]any) json.RawMessage {
		raw, err := json.Marshal(map[string]any{
			"meta": meta,
			"transaction": map[string]any{"message": map[string]any{
				"accountKeys":  []string{"11111111111111111111111111111111", pumpProgram},
				"instructions": instructions,
			}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	okMeta := map[string]any{"err": nil}

	if mints := scanTxCreate(build([]map[string]any{{"programIdIndex": 1, "data": tagged}}, okMeta)); len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("programIdIndex path = %v, want [%s]", mints, fixtureMint)
	}
	if mints := scanTxCreate(build([]map[string]any{{"programId": pumpProgram, "data": tagged}}, okMeta)); len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("legacy programId path = %v, want [%s]", mints, fixtureMint)
	}
	if mints := scanTxCreate(build([]map[string]any{{"programIdIndex": 0, "data": tagged}}, okMeta)); len(mints) != 0 {
		t.Errorf("non-pump instruction = %v, want none", mints)
	}
	if mints := scanTxCreate(build([]map[string]any{{"programIdIndex": 9, "data": tagged}}, okMeta)); len(mints) != 0 {
		t.Errorf("out-of-range index = %v, want none", mints)
	}
	if mints := scanTxCreate(build([]map[string]any{{"programIdIndex": 1, "data": buyB64}}, okMeta)); len(mints) != 0 {
		t.Errorf("buy discriminator = %v, want none", mints)
	}
	if mints := scanTxCreate(build([]map[string]any{{"programIdIndex": 1, "data": tagged}}, map[string]any{"err": map[string]any{"InstructionError": []any{0, "Custom"}}})); len(mints) != 0 {
		t.Errorf("failed transaction = %v, want none", mints)
	}
}

// fakeRPC drives backfillRange off canned answers.
type fakeRPC struct {
	slot  uint64
	block json.RawMessage
	err   error
	calls int
}

func (f *fakeRPC) GetSlot(context.Context) (uint64, error) { return f.slot, f.err }
func (f *fakeRPC) GetBlock(context.Context, uint64) (json.RawMessage, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	return f.block, nil
}

// backfillRange classifies getBlock failures: unavailable slots skip
// forward, retryable and transport errors get backfillRetries attempts
// then skip forward too, a fatal code stops the pass, and success emits
// the slot's launches with the gap window attached.
func TestBackfillRange(t *testing.T) {
	block, err := os.ReadFile("testdata/getblock.json")
	if err != nil {
		t.Fatal(err)
	}
	gapFrom := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

	t.Run("success emits and advances", func(t *testing.T) {
		gs := &geyserSource{client: &fakeRPC{block: json.RawMessage(block)}, seen: newMintDedupe(16)}
		out := make(chan gtLaunch, 4)
		if !gs.backfillRange(context.Background(), 100, gapFrom, out) {
			t.Fatal("want true")
		}
		if gs.hwm.Load() != 100 {
			t.Errorf("hwm = %d, want 100", gs.hwm.Load())
		}
		l := <-out
		if l.mint != fixtureMint || !l.backfilled || l.slot != 100 || !l.gapFrom.Equal(gapFrom) {
			t.Errorf("launch = %+v, want %s backfilled at slot 100 with the gap window", l, fixtureMint)
		}
	})

	t.Run("unavailable slot skips forward", func(t *testing.T) {
		gs := &geyserSource{client: &fakeRPC{err: &rpcError{Code: -32001, Message: "block not available"}}, seen: newMintDedupe(16)}
		out := make(chan gtLaunch, 4)
		if !gs.backfillRange(context.Background(), 100, gapFrom, out) {
			t.Fatal("want true")
		}
		if gs.hwm.Load() != 100 {
			t.Errorf("hwm = %d, want 100", gs.hwm.Load())
		}
		if len(out) != 0 {
			t.Errorf("emitted %+v, want nothing", out)
		}
	})

	t.Run("retryable exhausts then skips", func(t *testing.T) {
		rpc := &fakeRPC{err: &rpcError{Code: -32005, Message: "Server busy"}}
		gs := &geyserSource{client: rpc, seen: newMintDedupe(16)}
		out := make(chan gtLaunch, 4)
		if !gs.backfillRange(context.Background(), 100, gapFrom, out) {
			t.Fatal("want true")
		}
		if rpc.calls != backfillRetries {
			t.Errorf("calls = %d, want %d", rpc.calls, backfillRetries)
		}
		if gs.hwm.Load() != 100 {
			t.Errorf("hwm = %d, want 100", gs.hwm.Load())
		}
	})

	t.Run("transport error retries then skips", func(t *testing.T) {
		rpc := &fakeRPC{err: errors.New("connection reset by peer")}
		gs := &geyserSource{client: rpc, seen: newMintDedupe(16)}
		out := make(chan gtLaunch, 4)
		if !gs.backfillRange(context.Background(), 100, gapFrom, out) {
			t.Fatal("want true")
		}
		if rpc.calls != backfillRetries {
			t.Errorf("calls = %d, want %d", rpc.calls, backfillRetries)
		}
	})

	t.Run("fatal code stops", func(t *testing.T) {
		gs := &geyserSource{client: &fakeRPC{err: &rpcError{Code: -32602, Message: "Invalid params"}}, seen: newMintDedupe(16)}
		out := make(chan gtLaunch, 4)
		if gs.backfillRange(context.Background(), 100, gapFrom, out) {
			t.Fatal("want false")
		}
		if gs.hwm.Load() != 0 {
			t.Errorf("hwm = %d, want 0", gs.hwm.Load())
		}
	})

	t.Run("cancelled context stops", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		gs := &geyserSource{client: &fakeRPC{block: json.RawMessage(block)}, seen: newMintDedupe(16)}
		out := make(chan gtLaunch, 4)
		if gs.backfillRange(ctx, 100, gapFrom, out) {
			t.Fatal("want false")
		}
	})
}

// A v0 transaction resolves program ids from address lookup tables: the
// programIdIndex space continues past accountKeys into loadedAddresses
// (writable then readonly).
func TestScanTxCreateLoadedAddresses(t *testing.T) {
	raw, err := json.Marshal(map[string]any{
		"meta": map[string]any{
			"err": nil,
			"loadedAddresses": map[string]any{
				"writable": []string{},
				"readonly": []string{pumpProgram},
			},
		},
		"transaction": map[string]any{"message": map[string]any{
			"accountKeys":  []string{"11111111111111111111111111111111"},
			"instructions": []map[string]any{{"programIdIndex": 1, "data": base58Encode(cpiData(t))}},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	mints := scanTxCreate(raw)
	if len(mints) != 1 || mints[0] != fixtureMint {
		t.Errorf("scanTxCreate = %v, want [%s] via loadedAddresses", mints, fixtureMint)
	}
}

type flakyBlocks struct {
	errs  []error
	calls int
}

func (f *flakyBlocks) GetSlot(context.Context) (uint64, error) { return 0, nil }
func (f *flakyBlocks) GetBlock(context.Context, uint64) (json.RawMessage, error) {
	f.calls++
	if len(f.errs) > 0 {
		e := f.errs[0]
		f.errs = f.errs[1:]
		return nil, e
	}
	return json.RawMessage(`{}`), nil
}

// A rate limit is waited out, not counted as an unreadable slot; a slot the
// node will never serve returns at once.
func TestGetBlockRetry(t *testing.T) {
	f := &flakyBlocks{errs: []error{&rpcError{Code: 429, Message: "too many"}}}
	if _, err := getBlockRetry(context.Background(), f, 1); err != nil || f.calls != 2 {
		t.Errorf("429 then ok: err=%v calls=%d, want nil and 2", err, f.calls)
	}
	f = &flakyBlocks{errs: []error{&rpcError{Code: -32007, Message: "skipped"}}}
	if _, err := getBlockRetry(context.Background(), f, 1); err == nil || f.calls != 1 {
		t.Errorf("skipped slot: err=%v calls=%d, want an error after 1 call", err, f.calls)
	}
}
