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

var (
	gnsToken    = common.HexToAddress("0x6e5")
	gnsBridge   = common.HexToAddress("0xb1d")
	genesisGns  = new(big.Int).Mul(big.NewInt(1_000_000), big.NewInt(1e18))
	transferSig = crypto.Keccak256Hash([]byte("Transfer(address,address,uint256)"))
)

func vaultAddr(index uint8) common.Address {
	return common.BigToAddress(big.NewInt(int64(0x2000 + int(index))))
}

type fakeLog struct {
	address common.Address
	topics  []common.Hash
	words   []*big.Int
	tx      common.Hash
}

type fakeChain struct {
	t        *testing.T
	genesis  time.Time
	diamond  common.Address
	maxRange uint64

	mu            sync.Mutex
	head          uint64
	logs          map[uint64][]map[string]any
	poison        map[uint64]bool
	oiBeforeV10   map[oiSlot][2]*big.Int
	queried       [][2]uint64
	supply        map[uint64]*big.Int
	unseenG       *big.Int
	logsLag       uint64
	supplyMissing bool
	headers       []uint64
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
		supply:      map[uint64]*big.Int{}, unseenG: new(big.Int),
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

func (f *fakeChain) setLogsLag(d time.Duration) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.logsLag = uint64(d / blockSpacing)
}

func (f *fakeChain) setSupplyMissing(on bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.supplyMissing = on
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
	for _, lg := range logs {
		lg["address"] = f.diamond.Hex()
		f.appendLog(block, lg)
	}
}

func (f *fakeChain) appendLog(block uint64, lg map[string]any) {
	lg["blockNumber"] = hexutil.EncodeUint64(block)
	lg["logIndex"] = hexutil.EncodeUint64(uint64(len(f.logs[block])))
	f.logs[block] = append(f.logs[block], lg)
}

func (f *fakeChain) addLog(block uint64, lg fakeLog) {
	f.mu.Lock()
	defer f.mu.Unlock()
	topics := make([]string, len(lg.topics))
	for i, tp := range lg.topics {
		topics[i] = tp.Hex()
	}
	data := make([]byte, 0, len(lg.words)*32)
	for _, w := range lg.words {
		data = append(data, common.LeftPadBytes(w.Bytes(), 32)...)
	}
	f.appendLog(block, map[string]any{
		"address":          lg.address.Hex(),
		"topics":           topics,
		"data":             hexutil.Encode(data),
		"transactionHash":  lg.tx.Hex(),
		"blockHash":        common.Hash{}.Hex(),
		"transactionIndex": "0x0",
		"removed":          false,
	})
}

func (f *fakeChain) transfer(block uint64, tx common.Hash, from, to common.Address, gns int64) {
	amount := new(big.Int).Mul(big.NewInt(gns), big.NewInt(1e18))
	f.addLog(block, fakeLog{
		address: gnsToken,
		topics: []common.Hash{
			transferSig,
			common.BytesToHash(from.Bytes()),
			common.BytesToHash(to.Bytes()),
		},
		words: []*big.Int{amount},
		tx:    tx,
	})
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.supply[block] == nil {
		f.supply[block] = new(big.Int)
	}
	if from == (common.Address{}) {
		f.supply[block].Add(f.supply[block], amount)
	} else {
		f.supply[block].Sub(f.supply[block], amount)
	}
}

func (f *fakeChain) mintUnseen(gns int64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.unseenG.Add(f.unseenG, new(big.Int).Mul(big.NewInt(gns), big.NewInt(1e18)))
}

func (f *fakeChain) totalSupply(block uint64) *big.Int {
	out := new(big.Int).Add(genesisGns, f.unseenG)
	for n, delta := range f.supply {
		if n <= block {
			out.Add(out, delta)
		}
	}
	return out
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
			f.headers = append(f.headers, n)
		}
		ts := f.genesis.Add(time.Duration(n) * blockSpacing).Unix()
		return map[string]string{
			"number":    hexutil.EncodeUint64(n),
			"timestamp": hexutil.EncodeUint64(uint64(ts)),
		}, nil
	case "eth_getLogs":
		return f.getLogs(req.Params[0])
	case "eth_call":
		var tag string
		_ = json.Unmarshal(req.Params[1], &tag)
		block := f.head
		if tag != "latest" {
			block = hexutil.MustDecodeUint64(tag)
		}
		return f.call(req.Params[0], block)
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

func (f *fakeChain) queriedHeaders() []uint64 {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]uint64(nil), f.headers...)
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
		Address   []string   `json:"address"`
		Topics    [][]string `json:"topics"`
	}
	_ = json.Unmarshal(raw, &q)
	from, to := hexutil.MustDecodeUint64(q.FromBlock), hexutil.MustDecodeUint64(q.ToBlock)
	f.queried = append(f.queried, [2]uint64{from, to})
	if to-from+1 > f.maxRange {
		return nil, map[string]any{
			"code":    -32005,
			"message": "query returned more than 10000 results",
		}
	}
	to = min(to, f.head-f.logsLag)
	out := []map[string]any{}
	for n := from; n <= to; n++ {
		if f.poison[n] {
			return nil, map[string]any{"code": -32000, "message": "header not found"}
		}
		for _, lg := range f.logs[n] {
			if logMatches(lg, q.Address, q.Topics) {
				out = append(out, lg)
			}
		}
	}
	return out, nil
}

func logMatches(lg map[string]any, addresses []string, topics [][]string) bool {
	address, _ := lg["address"].(string)
	if len(addresses) > 0 && !containsFold(addresses, address) {
		return false
	}
	have := logTopics(lg)
	for i, options := range topics {
		if len(options) == 0 {
			continue
		}
		if i >= len(have) || !containsFold(options, have[i]) {
			return false
		}
	}
	return true
}

func logTopics(lg map[string]any) []string {
	switch tp := lg["topics"].(type) {
	case []string:
		return tp
	case []any:
		out := make([]string, len(tp))
		for i, v := range tp {
			out[i], _ = v.(string)
		}
		return out
	}
	return nil
}

func containsFold(options []string, v string) bool {
	for _, o := range options {
		if strings.EqualFold(o, v) {
			return true
		}
	}
	return false
}

func selectorOf(sig string) string {
	return hexutil.Encode(crypto.Keccak256([]byte(sig))[:4])
}

func (f *fakeChain) call(raw json.RawMessage, block uint64) (any, map[string]any) {
	var msg struct {
		To    string `json:"to"`
		Input string `json:"input"`
		Data  string `json:"data"`
	}
	_ = json.Unmarshal(raw, &msg)
	input := hexutil.MustDecode(msg.Input + strings.TrimPrefix(msg.Data, "0x"))
	if strings.EqualFold(msg.To, gnsToken.Hex()) {
		if f.supplyMissing {
			return nil, map[string]any{"code": -32000, "message": "missing trie node"}
		}
		return hexutil.Encode(words(f.totalSupply(block))), nil
	}
	if strings.EqualFold(msg.To, f.diamond.Hex()) {
		return f.diamondCall(input)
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
	case selectorOf("getAddresses()"):
		gns := new(big.Int).SetBytes(gnsToken.Bytes())
		return hexutil.Encode(words(gns, new(big.Int), new(big.Int))), nil
	case selectorOf("getGToken(uint8)"):
		vault := new(big.Int).SetBytes(vaultAddr(input[35]).Bytes())
		return hexutil.Encode(words(vault)), nil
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
