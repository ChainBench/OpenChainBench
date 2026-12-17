package gains_test

import (
	"encoding/json"
	"errors"
	"math/big"
	"os"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/google/go-cmp/cmp"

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
	if prices != len(loadReceipts(t)) {
		t.Errorf("%d execution prices decoded, want one per transaction", prices)
	}
}

func TestDecode_PartialIncrease(t *testing.T) {
	const partialIncrease = "0xe2d76f1d"
	var got []gains.Event
	for hash, logs := range loadReceipts(t) {
		if !strings.HasPrefix(hash.Hex(), partialIncrease) {
			continue
		}
		for _, lg := range logs {
			if ev, err := gains.NewDecoder().Decode(lg); err == nil {
				got = append(got, ev)
			}
		}
	}
	n := func(v int64) *big.Int { return big.NewInt(v) }
	want := []gains.Event{
		gains.HoldingFee{Collateral: 3, ToVault: n(184_856)},
		gains.Oi{Collateral: 3, Pair: 314, Long: n(7_200_000_000), Short: n(0)},
		gains.FeeShare{Kind: gains.FeeGov, Collateral: 3, Amount: n(169_998)},
		gains.FeeShare{Kind: gains.FeeOtc, Collateral: 3, Amount: n(2)},
		gains.FeeShare{Kind: gains.FeeVault, Collateral: 3, Amount: n(30_000)},
		gains.Fee{
			Collateral:   3,
			Trader:       common.HexToAddress("0x9Bb4562AE8a3Ef17580Dc54B9710D81Ae4343608"),
			PositionSize: n(1_000_000_000),
			OrderType:    8,
			TotalFees:    n(200_000),
		},
		gains.Price{Collateral: 3, UsdE8: n(99_984_621)},
	}
	ignorePos := cmp.FilterPath(func(p cmp.Path) bool {
		return p.Last().String() == ".Pos"
	}, cmp.Ignore())
	bigEqual := cmp.Comparer(func(a, b *big.Int) bool { return a.Cmp(b) == 0 })
	if diff := cmp.Diff(want, got, ignorePos, bigEqual); diff != "" {
		t.Errorf("decoded (-want +got):\n%s", diff)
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
