package app

import (
	"context"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

type chainSweep struct {
	chain       chain.Chain
	src         Source
	collaterals map[uint8]fold.Collateral
	contracts   gains.Contracts
	decoder     *gains.Decoder
}

func (sw chainSweep) foldDay(
	ctx context.Context,
	day utcday.Day,
	from, end uint64,
	carry fold.Carry,
) (fold.ChainDay, fold.Carry, error) {
	if end <= from {
		return fold.Day(day, sw.collaterals, carry, nil)
	}
	last := end - 1
	logs, err := sw.src.Logs(
		ctx, from, last, []common.Address{sw.chain.Diamond}, [][]common.Hash{sw.decoder.Topics()})
	if err != nil {
		return fold.ChainDay{}, fold.Carry{}, err
	}
	events, err := sw.decode(logs)
	if err != nil {
		return fold.ChainDay{}, fold.Carry{}, err
	}
	if err := gains.Verify(events); err != nil {
		return fold.ChainDay{}, fold.Carry{}, err
	}
	supply, err := sw.supplyChanges(ctx, from, last)
	if err != nil {
		return fold.ChainDay{}, fold.Carry{}, err
	}
	return fold.Day(day, sw.collaterals, carry, append(events, supply...))
}

func (sw chainSweep) decode(logs []types.Log) ([]gains.Event, error) {
	events := make([]gains.Event, 0, len(logs))
	for _, lg := range logs {
		if lg.Removed {
			continue
		}
		ev, err := sw.decoder.Decode(lg)
		if err != nil {
			return nil, fmt.Errorf("block %d log %d: %w", lg.BlockNumber, lg.Index, err)
		}
		events = append(events, ev)
	}
	return events, nil
}

func (sw chainSweep) supplyChanges(ctx context.Context, from, to uint64) ([]gains.Event, error) {
	c := sw.contracts
	if !c.HasGns() {
		return nil, nil
	}
	transfer, zero := gains.TransferTopic(), common.Hash{}
	mints, err := sw.src.Logs(ctx, from, to, []common.Address{c.Gns},
		[][]common.Hash{{transfer}, {zero}})
	if err != nil {
		return nil, err
	}
	burns, err := sw.src.Logs(ctx, from, to, []common.Address{c.Gns},
		[][]common.Hash{{transfer}, nil, {zero}})
	if err != nil {
		return nil, err
	}
	related, err := sw.supplyContext(ctx, from, to)
	if err != nil {
		return nil, err
	}
	return gains.SupplyChanges(c, append(mints, burns...), related)
}

func (sw chainSweep) supplyContext(ctx context.Context, from, to uint64) ([]types.Log, error) {
	c := sw.contracts
	var out []types.Log
	if len(c.Vaults) > 0 {
		flows, err := sw.src.Logs(ctx, from, to, c.Vaults, [][]common.Hash{gains.VaultFlowTopics()})
		if err != nil {
			return nil, err
		}
		out = append(out, flows...)
	}
	if c.Bridge != (common.Address{}) {
		bridged, err := sw.src.Logs(ctx, from, to, []common.Address{c.Bridge}, nil)
		if err != nil {
			return nil, err
		}
		out = append(out, bridged...)
	}
	return out, nil
}

func (sw chainSweep) supplyBefore(ctx context.Context, block, at uint64) (*big.Int, error) {
	supply, err := gains.TotalSupplyAt(ctx, sw.src, sw.contracts.Gns, at)
	if err != nil {
		return nil, err
	}
	changes, err := sw.supplyChanges(ctx, block, at)
	if err != nil {
		return nil, err
	}
	for _, ev := range changes {
		change, ok := ev.(gains.SupplyChange)
		if !ok {
			continue
		}
		if change.Mint {
			supply.Sub(supply, change.Amount)
			continue
		}
		supply.Add(supply, change.Amount)
	}
	return supply, nil
}
