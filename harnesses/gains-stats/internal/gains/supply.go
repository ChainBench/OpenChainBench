package gains

import (
	"context"
	"fmt"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

type SupplyCause uint8

const (
	CauseVault SupplyCause = iota + 1
	CauseRewards
	CauseBuyback
	CauseBridge
	CauseOther
)

type SupplyChange struct {
	Pos    Position
	Mint   bool
	Cause  SupplyCause
	Amount *big.Int
}

func (s SupplyChange) At() Position { return s.Pos }

type Buyback struct {
	Pos              Position
	Collateral       uint8
	CollateralAmount *big.Int
	ToTreasury       *big.Int
	ToStaking        *big.Int
}

func (b Buyback) At() Position { return b.Pos }

type Contracts struct {
	Diamond common.Address
	Gns     common.Address
	Bridge  common.Address
	Vaults  []common.Address
}

func (c Contracts) HasGns() bool { return c.Gns != (common.Address{}) }

func TransferTopic() common.Hash { return topic(sigTransfer) }

func ResolveContracts(
	ctx context.Context,
	caller Caller,
	diamond, bridge common.Address,
	collaterals []CollateralInfo,
) (Contracts, error) {
	out, err := caller.Call(ctx, diamond, selector("getAddresses()"))
	if err != nil {
		return Contracts{}, fmt.Errorf("getAddresses: %w", err)
	}
	if len(out) < wordSize {
		return Contracts{}, &LayoutError{Event: "getAddresses", Words: 1, Got: len(out)}
	}
	c := Contracts{Diamond: diamond, Gns: common.BytesToAddress(out[:wordSize]), Bridge: bridge}
	for _, info := range collaterals {
		data := append(
			selector("getGToken(uint8)"),
			common.LeftPadBytes([]byte{info.Index}, wordSize)...)
		res, err := caller.Call(ctx, diamond, data)
		if err != nil {
			return Contracts{}, fmt.Errorf("getGToken(%d): %w", info.Index, err)
		}
		if len(res) != wordSize {
			return Contracts{}, &LayoutError{Event: "getGToken", Words: 1, Got: len(res)}
		}
		if vault := common.BytesToAddress(res); vault != (common.Address{}) {
			c.Vaults = append(c.Vaults, vault)
		}
	}
	return c, nil
}

const (
	sigTransfer = "Transfer(address,address,uint256)"
	sigRefilled = "Refilled(address,uint256,uint256)"
	sigDepleted = "Depleted(address,uint256,uint256)"
)

func VaultFlowTopics() []common.Hash {
	return []common.Hash{topic(sigRefilled), topic(sigDepleted)}
}

type txFlags struct{ refill, deplete, bridge bool }

func SupplyChanges(c Contracts, transfers, related []types.Log) ([]Event, error) {
	flags := flagsByTx(c, related)
	out := make([]Event, 0, len(transfers))
	for _, lg := range transfers {
		p, err := read(lg, layout{"Transfer", 1, 3})
		if err != nil {
			return nil, err
		}
		from := common.BytesToAddress(lg.Topics[1].Bytes())
		to := common.BytesToAddress(lg.Topics[2].Bytes())
		mint := from == common.Address{}
		holder := from
		if mint {
			holder = to
		}
		out = append(out, SupplyChange{
			Pos:    position(lg),
			Mint:   mint,
			Cause:  supplyCause(c, holder, mint, flags[lg.TxHash]),
			Amount: amount(p[0]),
		})
	}
	return out, nil
}

func flagsByTx(c Contracts, related []types.Log) map[common.Hash]txFlags {
	vaults := map[common.Address]bool{}
	for _, v := range c.Vaults {
		vaults[v] = true
	}
	refilled, depleted := topic(sigRefilled), topic(sigDepleted)
	flags := map[common.Hash]txFlags{}
	for _, lg := range related {
		f := flags[lg.TxHash]
		switch {
		case lg.Address == c.Bridge:
			f.bridge = true
		case vaults[lg.Address] && len(lg.Topics) > 0 && lg.Topics[0] == refilled:
			f.refill = true
		case vaults[lg.Address] && len(lg.Topics) > 0 && lg.Topics[0] == depleted:
			f.deplete = true
		}
		flags[lg.TxHash] = f
	}
	return flags
}

func supplyCause(c Contracts, holder common.Address, mint bool, f txFlags) SupplyCause {
	switch {
	case mint && f.refill, !mint && f.deplete:
		return CauseVault
	case holder == c.Diamond && mint:
		return CauseRewards
	case holder == c.Diamond:
		return CauseBuyback
	case f.bridge:
		return CauseBridge
	}
	return CauseOther
}

func decodeBuyback(lg types.Log) (Event, error) {
	p, err := read(lg, layout{"OtcExecuted", 5, 2})
	if err != nil {
		return nil, err
	}
	collateral, err := u8(lg.Topics[1].Bytes())
	if err != nil {
		return nil, fmt.Errorf("OtcExecuted: %w", err)
	}
	return Buyback{
		Pos:              position(lg),
		Collateral:       collateral,
		CollateralAmount: amount(p[0]),
		ToTreasury:       amount(p[2]),
		ToStaking:        amount(p[3]),
	}, nil
}

type BlockCaller interface {
	CallAt(ctx context.Context, to common.Address, data []byte, block uint64) ([]byte, error)
}

func TotalSupplyAt(
	ctx context.Context,
	caller BlockCaller,
	token common.Address,
	block uint64,
) (*big.Int, error) {
	out, err := caller.CallAt(ctx, token, selector("totalSupply()"), block)
	if err != nil {
		return nil, fmt.Errorf("totalSupply at %d: %w", block, err)
	}
	if len(out) != wordSize {
		return nil, &LayoutError{Event: "totalSupply", Words: 1, Got: len(out)}
	}
	return amount(out), nil
}
