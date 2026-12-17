package app_test

import (
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
)

const (
	blockSpacing = 10 * time.Minute
	fakePairs    = 16
)

type fakeChain struct {
	t        *testing.T
	genesis  time.Time
	diamond  common.Address
	maxRange uint64

	mu          sync.Mutex
	head        uint64
	logs        map[uint64][]map[string]any
	poison      map[uint64]bool
	oiBeforeV10 map[oiSlot][2]*big.Int
	queried     [][2]uint64
}

type oiSlot struct {
	collateral uint8
	pair       uint16
}

func newFakeChain(t *testing.T, genesis time.Time, diamond common.Address) (*fakeChain, string) {
	t.Helper()
	f := &fakeChain{
		t: t, genesis: genesis, diamond: diamond, maxRange: 120,
		logs: map[uint64][]map[string]any{}, poison: map[uint64]bool{},
		oiBeforeV10: map[oiSlot][2]*big.Int{},
	}
	srv := httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func (f *fakeChain) blockAt(t time.Time) uint64 {
	return uint64(t.Sub(f.genesis) / blockSpacing)
}

func (f *fakeChain) setHead(t time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.head = f.blockAt(t)
}

func (f *fakeChain) setPoison(block uint64, on bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.poison[block] = on
}

func (f *fakeChain) addFixtureLogs(t *testing.T, path string, block uint64) {
	t.Helper()
	f.addFixtureLogsExcept(t, path, block, func(map[string]any) bool { return false })
}

func (f *fakeChain) addFixtureLogsExcept(
	t *testing.T,
	path string,
	block uint64,
	drop func(map[string]any) bool,
) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var all []map[string]any
	if err := json.Unmarshal(b, &all); err != nil {
		t.Fatal(err)
	}
	logs := all[:0]
	for _, lg := range all {
		if !drop(lg) {
			logs = append(logs, lg)
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	for i, lg := range logs {
		lg["address"] = f.diamond.Hex()
		lg["blockNumber"] = hexutil.EncodeUint64(block)
		lg["logIndex"] = hexutil.EncodeUint64(uint64(i))
		f.logs[block] = append(f.logs[block], lg)
	}
}

type rpcRequest struct {
	ID     json.RawMessage   `json:"id"`
	Method string            `json:"method"`
	Params []json.RawMessage `json:"params"`
}

func (f *fakeChain) serve(w http.ResponseWriter, r *http.Request) {
	var req rpcRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	result, rpcErr := f.handle(req)
	resp := map[string]any{"jsonrpc": "2.0", "id": req.ID}
	if rpcErr != nil {
		resp["error"] = rpcErr
	} else {
		resp["result"] = result
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

func (f *fakeChain) handle(req rpcRequest) (any, map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	switch req.Method {
	case "eth_getBlockByNumber":
		var tag string
		_ = json.Unmarshal(req.Params[0], &tag)
		n := f.head
		if tag != "latest" {
			n = hexutil.MustDecodeUint64(tag)
		}
		ts := f.genesis.Add(time.Duration(n) * blockSpacing).Unix()
		return map[string]string{
			"number":    hexutil.EncodeUint64(n),
			"timestamp": hexutil.EncodeUint64(uint64(ts)),
		}, nil
	case "eth_getLogs":
		return f.getLogs(req.Params[0])
	case "eth_call":
		return f.call(req.Params[0])
	}
	return nil, map[string]any{"code": -32601, "message": "method not found"}
}

func (f *fakeChain) setOiBeforeV10(collateral uint8, pair uint16, long, short *big.Int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.oiBeforeV10[oiSlot{collateral, pair}] = [2]*big.Int{long, short}
}

func (f *fakeChain) addOiBeforeV10Log(
	block uint64, slot oiSlot, movedLong bool, delta, long, short *big.Int,
) {
	f.mu.Lock()
	defer f.mu.Unlock()
	flag := func(b bool) *big.Int {
		if b {
			return big.NewInt(1)
		}
		return new(big.Int)
	}
	f.logs[block] = append(f.logs[block], map[string]any{
		"address": f.diamond.Hex(),
		"topics": []any{
			gains.TopicOiBeforeV10.Hex(),
			common.BigToHash(big.NewInt(int64(slot.collateral))).Hex(),
			common.BigToHash(big.NewInt(int64(slot.pair))).Hex(),
		},
		"data":             hexutil.Encode(words(flag(movedLong), flag(false), delta, long, short)),
		"blockNumber":      hexutil.EncodeUint64(block),
		"logIndex":         hexutil.EncodeUint64(uint64(len(f.logs[block]))),
		"transactionHash":  common.BigToHash(big.NewInt(int64(block))).Hex(),
		"transactionIndex": "0x0",
		"blockHash":        common.BigToHash(big.NewInt(int64(block))).Hex(),
		"removed":          false,
	})
}

func (f *fakeChain) queriedBlocks() [][2]uint64 {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([][2]uint64(nil), f.queried...)
}

func (f *fakeChain) getLogs(raw json.RawMessage) (any, map[string]any) {
	var q struct {
		FromBlock string     `json:"fromBlock"`
		ToBlock   string     `json:"toBlock"`
		Topics    [][]string `json:"topics"`
	}
	_ = json.Unmarshal(raw, &q)
	wanted := map[string]bool{}
	for _, t := range q.Topics[0] {
		wanted[strings.ToLower(t)] = true
	}
	from, to := hexutil.MustDecodeUint64(q.FromBlock), hexutil.MustDecodeUint64(q.ToBlock)
	f.queried = append(f.queried, [2]uint64{from, to})
	if to-from+1 > f.maxRange {
		return nil, map[string]any{
			"code":    -32005,
			"message": "query returned more than 10000 results",
		}
	}
	out := []map[string]any{}
	for n := from; n <= to; n++ {
		if f.poison[n] {
			return nil, map[string]any{"code": -32000, "message": "header not found"}
		}
		for _, lg := range f.logs[n] {
			topics, _ := lg["topics"].([]any)
			if first, _ := topics[0].(string); wanted[strings.ToLower(first)] {
				out = append(out, lg)
			}
		}
	}
	return out, nil
}

func (f *fakeChain) call(raw json.RawMessage) (any, map[string]any) {
	var msg struct {
		To    string `json:"to"`
		Input string `json:"input"`
		Data  string `json:"data"`
	}
	_ = json.Unmarshal(raw, &msg)
	if strings.EqualFold(msg.To, f.diamond.Hex()) {
		return f.diamondCall(hexutil.MustDecode(msg.Input + strings.TrimPrefix(msg.Data, "0x")))
	}
	symbols := map[string]string{
		tokenAddr(1).Hex(): "DAI",
		tokenAddr(2).Hex(): "WETH",
		tokenAddr(3).Hex(): "USDC",
	}
	stringType, _ := abi.NewType("string", "", nil)
	packed, err := abi.Arguments{
		{Type: stringType},
	}.Pack(
		symbols[common.HexToAddress(msg.To).Hex()],
	)
	if err != nil {
		f.t.Error(err)
	}
	return hexutil.Encode(packed), nil
}

func (f *fakeChain) diamondCall(input []byte) (any, map[string]any) {
	switch hexutil.Encode(input[:4]) {
	case hexutil.Encode(crypto.Keccak256([]byte("getCollaterals()"))[:4]):
		return hexutil.Encode(collateralsResult()), nil
	case hexutil.Encode(crypto.Keccak256([]byte("pairsCount()"))[:4]):
		return hexutil.Encode(words(big.NewInt(fakePairs))), nil
	case hexutil.Encode(crypto.Keccak256([]byte("getBorrowingPairOiBeforeV10(uint8,uint16)"))[:4]):
		slot := oiSlot{
			collateral: input[4+31],
			pair:       uint16(new(big.Int).SetBytes(input[4+32 : 4+64]).Uint64()),
		}
		sides, ok := f.oiBeforeV10[slot]
		if !ok {
			sides = [2]*big.Int{new(big.Int), new(big.Int)}
		}
		return hexutil.Encode(words(sides[0], sides[1], new(big.Int), new(big.Int))), nil
	}
	return nil, map[string]any{"code": 3, "message": "execution reverted"}
}

func words(values ...*big.Int) []byte {
	out := make([]byte, 0, len(values)*32)
	for _, v := range values {
		out = append(out, common.LeftPadBytes(v.Bytes(), 32)...)
	}
	return out
}

func tokenAddr(i int) common.Address { return common.BigToAddress(big.NewInt(int64(0x1000 + i))) }

func collateralsResult() []byte {
	precisions := []int64{18, 18, 6}
	fields := []*big.Int{big.NewInt(32), big.NewInt(int64(len(precisions)))}
	for i, p := range precisions {
		precision := new(big.Int).Exp(big.NewInt(10), big.NewInt(p), nil)
		fields = append(
			fields,
			new(big.Int).SetBytes(tokenAddr(i+1).Bytes()),
			big.NewInt(1),
			big.NewInt(0),
			precision,
			big.NewInt(1),
		)
	}
	return words(fields...)
}
