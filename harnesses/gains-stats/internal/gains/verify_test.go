package gains_test

import (
	"encoding/json"
	"errors"
	"os"
	"testing"

	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
)

func TestVerify_RealArbitrumReceipts(t *testing.T) {
	if err := gains.Verify(decodeAll(t, func(types.Log) bool { return false })); err != nil {
		t.Fatal(err)
	}
}

func TestVerify_MissingEvent(t *testing.T) {
	for _, tc := range []struct {
		name  string
		event string
	}{
		{"execution", "MarketExecuted((address,uint32),address,uint32," +
			"(address,uint32,uint16,uint24,bool,bool,uint8,uint8,uint120,uint64,uint64,uint64,bool,uint160,uint24)," +
			"bool,uint256,uint256,uint256,(uint256,int256,int256,int256,int256,uint64),int256,uint256,uint256)"},
		{"fees", "FeesProcessed(uint8,address,uint256,uint8,uint256)"},
		{"gov share", "GovFeeCharged(address,uint8,uint256)"},
		{"open interest", "PairOiAfterV10Updated(uint8,uint16,uint256,uint256,bool,bool," +
			"(uint128,uint128),(uint128,uint128))"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dropped := crypto.Keccak256Hash([]byte(tc.event))
			events := decodeAll(t, func(lg types.Log) bool { return lg.Topics[0] == dropped })

			var txErr *gains.TxError
			if err := gains.Verify(events); !errors.As(err, &txErr) {
				t.Fatalf("err = %v, want TxError", err)
			}
		})
	}
}

func TestVerify_CanceledIncreaseChargesGovFeeOnly(t *testing.T) {
	b, err := os.ReadFile("testdata/arbitrum_canceled_increase.json")
	if err != nil {
		t.Fatal(err)
	}
	var logs []types.Log
	if err := json.Unmarshal(b, &logs); err != nil {
		t.Fatal(err)
	}
	decoder := gains.NewDecoder()
	var events []gains.Event
	canceled := 0
	for _, lg := range logs {
		ev, err := decoder.Decode(lg)
		if errors.Is(err, gains.ErrUnknownTopic) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if p, ok := ev.(gains.Price); ok && p.Canceled {
			canceled++
		}
		events = append(events, ev)
	}

	err = gains.Verify(events)

	if err != nil || canceled != 1 {
		t.Fatalf("err = %v, %d canceled executions; want nil and 1", err, canceled)
	}
}

func decodeAll(t *testing.T, drop func(types.Log) bool) []gains.Event {
	t.Helper()
	decoder := gains.NewDecoder()
	var events []gains.Event
	for _, logs := range loadReceipts(t) {
		for _, lg := range logs {
			if drop(lg) {
				continue
			}
			ev, err := decoder.Decode(lg)
			if errors.Is(err, gains.ErrUnknownTopic) {
				continue
			}
			if err != nil {
				t.Fatal(err)
			}
			events = append(events, ev)
		}
	}
	return events
}
