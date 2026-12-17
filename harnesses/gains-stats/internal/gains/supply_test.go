package gains_test

import (
	"math/big"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
)

var (
	diamond  = common.HexToAddress("0xd1a")
	bridge   = common.HexToAddress("0xb1d")
	vault    = common.HexToAddress("0x7a1")
	stranger = common.HexToAddress("0x5e1")
	user     = common.HexToAddress("0xa11ce")
	txHash   = common.HexToHash("0x01")
	refilled = gains.VaultFlowTopics()[0]
	depleted = gains.VaultFlowTopics()[1]
)

func transferLog(from, to common.Address) types.Log {
	return types.Log{
		Topics: []common.Hash{
			gains.TransferTopic(),
			common.BytesToHash(from.Bytes()),
			common.BytesToHash(to.Bytes()),
		},
		Data:   common.LeftPadBytes(big.NewInt(1).Bytes(), 32),
		TxHash: txHash,
	}
}

func relatedLog(address common.Address, topic common.Hash) types.Log {
	return types.Log{Address: address, Topics: []common.Hash{topic}, TxHash: txHash}
}

func TestSupplyChanges_Cause(t *testing.T) {
	contracts := gains.Contracts{Diamond: diamond, Bridge: bridge, Vaults: []common.Address{vault}}
	zero := common.Address{}
	mintToUser, burnFromUser := transferLog(zero, user), transferLog(user, zero)
	mintToDiamond, burnFromDiamond := transferLog(zero, diamond), transferLog(diamond, zero)
	bridgeLog := relatedLog(bridge, common.HexToHash("0x99"))
	cases := []struct {
		name     string
		transfer types.Log
		related  []types.Log
		want     gains.SupplyCause
	}{
		{"refill beats bridge", mintToUser,
			[]types.Log{bridgeLog, relatedLog(vault, refilled)}, gains.CauseVault},
		{"refill beats rewards", mintToDiamond,
			[]types.Log{relatedLog(vault, refilled)}, gains.CauseVault},
		{"deplete beats buyback", burnFromDiamond,
			[]types.Log{relatedLog(vault, depleted)}, gains.CauseVault},
		{"rewards beats bridge", mintToDiamond, []types.Log{bridgeLog}, gains.CauseRewards},
		{"buyback beats bridge", burnFromDiamond, []types.Log{bridgeLog}, gains.CauseBuyback},
		{"bridge in", mintToUser, []types.Log{bridgeLog}, gains.CauseBridge},
		{"bridge out", burnFromUser, []types.Log{bridgeLog}, gains.CauseBridge},
		{"refill does not tag a burn", burnFromUser,
			[]types.Log{relatedLog(vault, refilled)}, gains.CauseOther},
		{"deplete does not tag a mint", mintToUser,
			[]types.Log{relatedLog(vault, depleted)}, gains.CauseOther},
		{"refill from another contract", mintToUser,
			[]types.Log{relatedLog(stranger, refilled)}, gains.CauseOther},
		{"no related log", mintToUser, nil, gains.CauseOther},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			events, err := gains.SupplyChanges(contracts, []types.Log{tc.transfer}, tc.related)
			if err != nil {
				t.Fatal(err)
			}

			if got := events[0].(gains.SupplyChange).Cause; got != tc.want {
				t.Errorf("cause = %d, want %d", got, tc.want)
			}
		})
	}
}
