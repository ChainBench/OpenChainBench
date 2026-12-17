package gains

import (
	"context"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
)

const borrowingPairOiWords = 4

var PrecisionBeforeV10 = big.NewInt(10_000_000_000)

func PairsCount(ctx context.Context, caller Caller, diamond common.Address) (uint16, error) {
	out, err := caller.Call(ctx, diamond, selector("pairsCount()"))
	if err != nil {
		return 0, fmt.Errorf("pairsCount: %w", err)
	}
	if len(out) != wordSize {
		return 0, &LayoutError{Event: "pairsCount", Words: 1, Got: len(out)}
	}
	n, err := u16(out)
	if err != nil {
		return 0, fmt.Errorf("pairsCount: %w", err)
	}
	return n, nil
}

func PairOiBeforeV10(
	ctx context.Context,
	caller Caller,
	diamond common.Address,
	collateral uint8,
	pair uint16,
) (long, short *big.Int, err error) {
	u8Type, _ := abi.NewType("uint8", "", nil)
	u16Type, _ := abi.NewType("uint16", "", nil)
	args, err := abi.Arguments{{Type: u8Type}, {Type: u16Type}}.Pack(collateral, pair)
	if err != nil {
		return nil, nil, err
	}
	call := append(selector("getBorrowingPairOiBeforeV10(uint8,uint16)"), args...)
	out, err := caller.Call(ctx, diamond, call)
	if err != nil {
		return nil, nil, fmt.Errorf("getBorrowingPairOiBeforeV10(%d,%d): %w", collateral, pair, err)
	}
	if len(out) != borrowingPairOiWords*wordSize {
		return nil, nil, &LayoutError{
			Event: "getBorrowingPairOiBeforeV10",
			Words: borrowingPairOiWords,
			Got:   len(out),
		}
	}
	return amount(out[:wordSize]), amount(out[wordSize : 2*wordSize]), nil
}
