package gains

import (
	"context"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

const collateralTupleWords = 5

type Caller interface {
	Call(ctx context.Context, to common.Address, data []byte) ([]byte, error)
}

type CollateralInfo struct {
	Index     uint8
	Token     common.Address
	Symbol    string
	Precision *big.Int
}

func selector(signature string) []byte {
	return crypto.Keccak256([]byte(signature))[:4]
}

func Collaterals(
	ctx context.Context,
	caller Caller,
	diamond common.Address,
) ([]CollateralInfo, error) {
	out, err := caller.Call(ctx, diamond, selector("getCollaterals()"))
	if err != nil {
		return nil, fmt.Errorf("getCollaterals: %w", err)
	}
	tuples, err := decodeCollateralTuples(out)
	if err != nil {
		return nil, err
	}
	infos := make([]CollateralInfo, 0, len(tuples))
	for i, t := range tuples {
		symbol, err := tokenSymbol(ctx, caller, t.Token)
		if err != nil {
			return nil, err
		}
		infos = append(infos, CollateralInfo{
			Index:     uint8(i + 1),
			Token:     t.Token,
			Symbol:    symbol,
			Precision: t.Precision,
		})
	}
	return infos, nil
}

func decodeCollateralTuples(out []byte) ([]CollateralInfo, error) {
	if len(out) < 2*wordSize {
		return nil, &LayoutError{Event: "getCollaterals", Words: 2, Got: len(out)}
	}
	count, err := u8(out[wordSize : 2*wordSize])
	if err != nil {
		return nil, fmt.Errorf("getCollaterals count: %w", err)
	}
	n := int(count)
	body := out[2*wordSize:]
	if len(body) != n*collateralTupleWords*wordSize {
		return nil, &LayoutError{
			Event: "getCollaterals",
			Words: 2 + n*collateralTupleWords,
			Got:   len(out),
		}
	}
	tuples := make([]CollateralInfo, n)
	for i := range tuples {
		w := body[i*collateralTupleWords*wordSize:]
		tuples[i] = CollateralInfo{
			Token:     common.BytesToAddress(w[:wordSize]),
			Precision: new(big.Int).SetBytes(w[3*wordSize : 4*wordSize]),
		}
	}
	return tuples, nil
}

func tokenSymbol(ctx context.Context, caller Caller, token common.Address) (string, error) {
	out, err := caller.Call(ctx, token, selector("symbol()"))
	if err != nil {
		return "", fmt.Errorf("symbol of %s: %w", token, err)
	}
	stringType, err := abi.NewType("string", "", nil)
	if err != nil {
		return "", err
	}
	values, err := abi.Arguments{{Type: stringType}}.Unpack(out)
	if err != nil {
		return "", fmt.Errorf("decode symbol of %s: %w", token, err)
	}
	symbol, _ := values[0].(string)
	return symbol, nil
}
