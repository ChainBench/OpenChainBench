package gains

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

const (
	tradeTuple = "(address,uint32,uint16,uint24,bool,bool,uint8,uint8,uint120,uint64," +
		"uint64,uint64,bool,uint160,uint24)"
	priceImpactTuple = "(uint256,int256,int256,int256,int256,uint64)"
	wordSize         = 32
	liqCloseType     = 6

	sigFeesProcessed = "FeesProcessed(uint8,address,uint256,uint8,uint256)"
	sigOi            = "PairOiAfterV10Updated(uint8,uint16,uint256,uint256,bool,bool," +
		"(uint128,uint128),(uint128,uint128))"
	sigMarketExecuted = "MarketExecuted((address,uint32),address,uint32," + tradeTuple +
		",bool,uint256,uint256,uint256," + priceImpactTuple + ",int256,uint256,uint256)"
	sigLimitExecuted = "LimitExecuted((address,uint32),address,uint32,uint32," + tradeTuple +
		",address,uint8,uint256,uint256,uint256," + priceImpactTuple +
		",int256,uint256,uint256,bool)"
	sigOtcExecuted = "OtcExecuted(uint8,uint256,uint256,uint256,uint256,uint256)"
	sigHoldingFees = "HoldingFeesChargedOnTrade(uint8,address,uint32,uint64," +
		"(int256,uint256,uint256,int256),uint256,uint256,uint256,int256)"
)

type FeeKind uint8

const (
	FeeGov FeeKind = iota + 1
	FeeVault
	FeeVaultOc
	FeeOtc
	FeeReferral
	FeeTrigger
)

var (
	ErrUnknownTopic = errors.New("unknown event topic")
	ErrOutOfRange   = errors.New("value out of range")
)

type LayoutError struct {
	Event string
	Words int
	Got   int
}

func (e *LayoutError) Error() string {
	return fmt.Sprintf("%s: want %d data words, got %d bytes", e.Event, e.Words, e.Got)
}

type Position struct {
	Block uint64
	Index uint
	Tx    common.Hash
}

type Event interface {
	At() Position
}

type Fee struct {
	Pos          Position
	Collateral   uint8
	Trader       common.Address
	PositionSize *big.Int
	OrderType    uint8
	TotalFees    *big.Int
}

func (f Fee) At() Position        { return f.Pos }
func (f Fee) IsLiquidation() bool { return f.OrderType == liqCloseType }

type FeeShare struct {
	Pos        Position
	Kind       FeeKind
	Collateral uint8
	Amount     *big.Int
}

func (f FeeShare) At() Position { return f.Pos }

type HoldingFee struct {
	Pos        Position
	Collateral uint8
	ToVault    *big.Int
}

func (h HoldingFee) At() Position { return h.Pos }

type Oi struct {
	Pos        Position
	Collateral uint8
	Pair       uint16
	Long       *big.Int
	Short      *big.Int
}

func (o Oi) At() Position { return o.Pos }

type Price struct {
	Pos        Position
	Collateral uint8
	UsdE8      *big.Int
}

func (p Price) At() Position { return p.Pos }

type decodeFunc func(types.Log) (Event, error)

type Decoder struct {
	byTopic map[common.Hash]decodeFunc
}

func NewDecoder() *Decoder {
	byTopic := map[common.Hash]decodeFunc{
		topic(sigFeesProcessed):  decodeFee,
		topic(sigOi):             decodeOi,
		topic(sigMarketExecuted): priceDecoder(layout{"MarketExecuted", 30, 3}, 29),
		topic(sigLimitExecuted):  priceDecoder(layout{"LimitExecuted", 32, 4}, 30),
		topic(sigHoldingFees):    decodeHoldingFee,
		topic(sigOtcExecuted):    decodeBuyback,
	}
	shares := map[string]FeeKind{
		"GovFeeCharged":      FeeGov,
		"GTokenFeeCharged":   FeeVault,
		"GTokenOcFeeCharged": FeeVaultOc,
		"GnsOtcFeeCharged":   FeeOtc,
		"ReferralFeeCharged": FeeReferral,
		"TriggerFeeCharged":  FeeTrigger,
	}
	for name, kind := range shares {
		byTopic[topic(name+"(address,uint8,uint256)")] = feeShareDecoder(kind)
	}
	return &Decoder{byTopic: byTopic}
}

func (d *Decoder) Topics() []common.Hash {
	out := make([]common.Hash, 0, len(d.byTopic))
	for t := range d.byTopic {
		out = append(out, t)
	}
	return out
}

func (d *Decoder) Decode(lg types.Log) (Event, error) {
	if len(lg.Topics) == 0 {
		return nil, ErrUnknownTopic
	}
	dec, ok := d.byTopic[lg.Topics[0]]
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrUnknownTopic, lg.Topics[0])
	}
	return dec(lg)
}

func decodeFee(lg types.Log) (Event, error) {
	p, err := read(lg, layout{"FeesProcessed", 3, 3})
	if err != nil {
		return nil, err
	}
	collateral, err1 := u8(lg.Topics[1].Bytes())
	orderType, err2 := u8(p[1])
	if err := errors.Join(err1, err2); err != nil {
		return nil, fmt.Errorf("FeesProcessed: %w", err)
	}
	return Fee{
		Pos:          position(lg),
		Collateral:   collateral,
		Trader:       common.BytesToAddress(lg.Topics[2].Bytes()),
		PositionSize: amount(p[0]),
		OrderType:    orderType,
		TotalFees:    amount(p[2]),
	}, nil
}

func feeShareDecoder(kind FeeKind) decodeFunc {
	return func(lg types.Log) (Event, error) {
		p, err := read(lg, layout{"FeeCharged", 1, 3})
		if err != nil {
			return nil, err
		}
		collateral, err := u8(lg.Topics[2].Bytes())
		if err != nil {
			return nil, fmt.Errorf("FeeCharged: %w", err)
		}
		return FeeShare{
			Pos:        position(lg),
			Kind:       kind,
			Collateral: collateral,
			Amount:     amount(p[0]),
		}, nil
	}
}

func decodeHoldingFee(lg types.Log) (Event, error) {
	p, err := read(lg, layout{"HoldingFeesChargedOnTrade", 9, 4})
	if err != nil {
		return nil, err
	}
	collateral, err := u8(lg.Topics[1].Bytes())
	if err != nil {
		return nil, fmt.Errorf("HoldingFeesChargedOnTrade: %w", err)
	}
	return HoldingFee{Pos: position(lg), Collateral: collateral, ToVault: amount(p[6])}, nil
}

func decodeOi(lg types.Log) (Event, error) {
	p, err := read(lg, layout{"PairOiAfterV10Updated", 8, 3})
	if err != nil {
		return nil, err
	}
	collateral, err1 := u8(lg.Topics[1].Bytes())
	pair, err2 := u16(lg.Topics[2].Bytes())
	if err := errors.Join(err1, err2); err != nil {
		return nil, fmt.Errorf("PairOiAfterV10Updated: %w", err)
	}
	return Oi{
		Pos:        position(lg),
		Collateral: collateral,
		Pair:       pair,
		Long:       amount(p[4]),
		Short:      amount(p[5]),
	}, nil
}

func priceDecoder(l layout, priceWord int) decodeFunc {
	const collateralWord = 8
	return func(lg types.Log) (Event, error) {
		p, err := read(lg, l)
		if err != nil {
			return nil, err
		}
		collateral, err := u8(p[collateralWord])
		if err != nil {
			return nil, fmt.Errorf("%s: %w", l.event, err)
		}
		return Price{Pos: position(lg), Collateral: collateral, UsdE8: amount(p[priceWord])}, nil
	}
}

type layout struct {
	event  string
	words  int
	topics int
}

func read(lg types.Log, l layout) ([][]byte, error) {
	if len(lg.Data) != l.words*wordSize || len(lg.Topics) != l.topics {
		return nil, &LayoutError{Event: l.event, Words: l.words, Got: len(lg.Data)}
	}
	out := make([][]byte, l.words)
	for i := range out {
		out[i] = lg.Data[i*wordSize : (i+1)*wordSize]
	}
	return out, nil
}

func amount(word []byte) *big.Int { return new(big.Int).SetBytes(word) }

func u8(word []byte) (uint8, error) {
	tail, err := low(word, 1)
	if err != nil {
		return 0, err
	}
	return tail[0], nil
}

func u16(word []byte) (uint16, error) {
	tail, err := low(word, 2)
	if err != nil {
		return 0, err
	}
	return binary.BigEndian.Uint16(tail), nil
}

func low(word []byte, size int) ([]byte, error) {
	head := len(word) - size
	for _, b := range word[:head] {
		if b != 0 {
			return nil, fmt.Errorf("%w: %x", ErrOutOfRange, word)
		}
	}
	return word[head:], nil
}

func position(lg types.Log) Position {
	return Position{Block: lg.BlockNumber, Index: lg.Index, Tx: lg.TxHash}
}

func topic(signature string) common.Hash {
	return crypto.Keccak256Hash([]byte(signature))
}
