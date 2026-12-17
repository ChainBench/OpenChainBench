package app_test

import (
	"encoding/hex"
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
)

const blockSpacing = 10 * time.Minute

type fakeChain struct {
	t        *testing.T
	genesis  time.Time
	diamond  common.Address
	maxRange uint64

	mu     sync.Mutex
	head   uint64
	logs   map[uint64][]map[string]any
	poison map[uint64]bool
}

func newFakeChain(t *testing.T, genesis time.Time, diamond common.Address) (*fakeChain, string) {
	t.Helper()
	f := &fakeChain{
		t: t, genesis: genesis, diamond: diamond, maxRange: 120,
		logs: map[uint64][]map[string]any{}, poison: map[uint64]bool{},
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
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var logs []map[string]any
	if err := json.Unmarshal(b, &logs); err != nil {
		t.Fatal(err)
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
		return hexutil.Encode(collateralsResult()), nil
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

func tokenAddr(i int) common.Address { return common.BigToAddress(big.NewInt(int64(0x1000 + i))) }

func collateralsResult() []byte {
	precisions := []int64{18, 18, 6}
	words := []*big.Int{big.NewInt(32), big.NewInt(int64(len(precisions)))}
	for i, p := range precisions {
		precision := new(big.Int).Exp(big.NewInt(10), big.NewInt(p), nil)
		words = append(
			words,
			new(big.Int).SetBytes(tokenAddr(i+1).Bytes()),
			big.NewInt(1),
			big.NewInt(0),
			precision,
			big.NewInt(1),
		)
	}
	out := make([]byte, 0, len(words)*32)
	for _, w := range words {
		out = append(out, common.LeftPadBytes(w.Bytes(), 32)...)
	}
	return out
}

func fixtureVolumeCents(t *testing.T, path string) int64 {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var logs []struct {
		Topics []string `json:"topics"`
		Data   string   `json:"data"`
	}
	if err := json.Unmarshal(b, &logs); err != nil {
		t.Fatal(err)
	}
	const feesProcessed = "0x71555a7cc983000fe069574303ed2e47aa16417d297441f6d5e314bd6c58b2fe"
	total := new(big.Int)
	for _, lg := range logs {
		if lg.Topics[0] != feesProcessed {
			continue
		}
		data, _ := hex.DecodeString(strings.TrimPrefix(lg.Data, "0x"))
		total.Add(total, new(big.Int).SetBytes(data[:32]))
	}
	return new(big.Int).Quo(total, big.NewInt(10_000)).Int64()
}
