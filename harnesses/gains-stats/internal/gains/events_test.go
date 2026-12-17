package gains_test

import (
	"encoding/json"
	"errors"
	"os"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
)

func loadReceipts(t *testing.T) map[common.Hash][]types.Log {
	t.Helper()
	b, err := os.ReadFile("testdata/arbitrum_receipts.json")
	if err != nil {
		t.Fatal(err)
	}
	var logs []types.Log
	if err := json.Unmarshal(b, &logs); err != nil {
		t.Fatal(err)
	}
	byTx := map[common.Hash][]types.Log{}
	for _, lg := range logs {
		byTx[lg.TxHash] = append(byTx[lg.TxHash], lg)
	}
	return byTx
}

func TestDecode_RealArbitrumReceipts(t *testing.T) {
	decoder := gains.NewDecoder()
	const usdcIndex, minUsdcE8, maxUsdcE8 = 3, 99_000_000, 101_000_000
	prices := 0
	for tx, logs := range loadReceipts(t) {
		fees, govShares := 0, 0
		for _, lg := range logs {
			ev, err := decoder.Decode(lg)
			if errors.Is(err, gains.ErrUnknownTopic) {
				continue
			}
			if err != nil {
				t.Fatalf("tx %s log %d: %v", tx, lg.Index, err)
			}
			switch e := ev.(type) {
			case gains.Fee:
				fees++
				empty := e.PositionSize.Sign() <= 0 || e.TotalFees.Sign() <= 0
				if e.Collateral != usdcIndex || empty {
					t.Errorf("tx %s: fee %+v", tx, e)
				}
			case gains.FeeShare:
				if e.Kind == gains.FeeGov {
					govShares++
				}
			case gains.Price:
				prices++
				usd := e.UsdE8.Int64()
				if e.Collateral != usdcIndex || usd < minUsdcE8 || usd > maxUsdcE8 {
					t.Errorf("tx %s: price %+v", tx, e)
				}
			}
		}
		if fees != 1 || govShares == 0 {
			t.Errorf("tx %s: %d FeesProcessed, %d GovFeeCharged", tx, fees, govShares)
		}
	}
	if prices < 5 {
		t.Errorf("%d execution prices decoded, want one per market or limit execution", prices)
	}
}

func TestDecode_LayoutMismatch(t *testing.T) {
	decoder := gains.NewDecoder()
	var lg types.Log
	for _, logs := range loadReceipts(t) {
		for _, l := range logs {
			if _, err := decoder.Decode(l); err == nil {
				lg = l
			}
		}
	}
	lg.Data = append(lg.Data, make([]byte, 32)...)

	_, err := decoder.Decode(lg)

	var layout *gains.LayoutError
	if !errors.As(err, &layout) {
		t.Fatalf("err = %v, want LayoutError", err)
	}
}
