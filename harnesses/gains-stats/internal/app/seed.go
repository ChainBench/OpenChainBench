package app

import (
	"context"
	"fmt"
	"sort"

	"github.com/ethereum/go-ethereum/common"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
)

func seedOiBeforeV10(
	ctx context.Context,
	c chain.Chain,
	src Source,
	collaterals map[uint8]fold.Collateral,
) (fold.Carry, error) {
	carry := fold.NewCarry()
	if err := readOiBeforeV10(ctx, c, src, collaterals, carry.OiBeforeV10); err != nil {
		return fold.Carry{}, err
	}
	head, err := src.Head(ctx)
	if err != nil {
		return fold.Carry{}, err
	}
	start, err := dayStart(ctx, src, c.FirstDay, head, 0)
	if err != nil {
		return fold.Carry{}, err
	}
	logs, err := src.Logs(ctx, start.Number, head.Number,
		[]common.Address{c.Diamond}, [][]common.Hash{{gains.TopicOiBeforeV10}})
	if err != nil {
		return fold.Carry{}, err
	}
	sort.SliceStable(logs, func(i, j int) bool {
		if logs[i].BlockNumber != logs[j].BlockNumber {
			return logs[i].BlockNumber < logs[j].BlockNumber
		}
		return logs[i].Index < logs[j].Index
	})
	decoder := gains.NewDecoder()
	unwound := map[fold.OiKey]bool{}
	for _, lg := range logs {
		if lg.Removed {
			continue
		}
		ev, err := decoder.Decode(lg)
		if err != nil {
			return fold.Carry{}, fmt.Errorf("block %d log %d: %w", lg.BlockNumber, lg.Index, err)
		}
		oi, ok := ev.(gains.OiBeforeV10)
		if !ok {
			continue
		}
		key := fold.OiKey{Collateral: oi.Collateral, Pair: oi.Pair}
		if unwound[key] {
			continue
		}
		unwound[key] = true
		long, short := oi.Before()
		carry.OiBeforeV10[key] = fold.OiSides{Long: long, Short: short}
	}
	return carry, nil
}

func readOiBeforeV10(
	ctx context.Context,
	c chain.Chain,
	src Source,
	collaterals map[uint8]fold.Collateral,
	book map[fold.OiKey]fold.OiSides,
) error {
	pairs, err := gains.PairsCount(ctx, src, c.Diamond)
	if err != nil {
		return err
	}
	for idx := range collaterals {
		for pair := range pairs {
			long, short, err := gains.PairOiBeforeV10(ctx, src, c.Diamond, idx, pair)
			if err != nil {
				return err
			}
			if long.Sign() != 0 || short.Sign() != 0 {
				key := fold.OiKey{Collateral: idx, Pair: pair}
				book[key] = fold.OiSides{Long: long, Short: short}
			}
		}
	}
	return nil
}
