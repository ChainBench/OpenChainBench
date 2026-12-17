package gains

import (
	"fmt"
	"math/big"
	"slices"

	"github.com/ethereum/go-ethereum/common"
)

type TxError struct {
	Tx     common.Hash
	Reason string
}

func (e *TxError) Error() string {
	return fmt.Sprintf("tx %s: %s", e.Tx, e.Reason)
}

type txEvents struct {
	fees, executions []uint8
	totalFees        *big.Int
	shared           *big.Int
	shares, oi       int
}

func Verify(events []Event) error {
	byTx := map[common.Hash]*txEvents{}
	order := []common.Hash{}
	of := func(tx common.Hash) *txEvents {
		t, ok := byTx[tx]
		if !ok {
			t = &txEvents{totalFees: new(big.Int), shared: new(big.Int)}
			byTx[tx] = t
			order = append(order, tx)
		}
		return t
	}
	for _, ev := range events {
		t := of(ev.At().Tx)
		switch e := ev.(type) {
		case Fee:
			t.fees = append(t.fees, e.Collateral)
			t.totalFees.Add(t.totalFees, e.TotalFees)
		case Price:
			if !e.Canceled {
				t.executions = append(t.executions, e.Collateral)
			}
		case FeeShare:
			t.shares++
			t.shared.Add(t.shared, e.Amount)
		case Oi, OiBeforeV10:
			t.oi++
		}
	}
	for _, tx := range order {
		if reason := byTx[tx].inconsistency(); reason != "" {
			return &TxError{Tx: tx, Reason: reason}
		}
	}
	return nil
}

func (t *txEvents) inconsistency() string {
	slices.Sort(t.fees)
	slices.Sort(t.executions)
	if !slices.Equal(t.fees, t.executions) {
		return fmt.Sprintf("FeesProcessed on collaterals %v, executions on %v",
			t.fees, t.executions)
	}
	if len(t.fees) == 0 {
		return ""
	}
	if t.oi == 0 {
		return "execution without an open interest update"
	}
	unshared := new(big.Int).Sub(t.totalFees, t.shared)
	if unshared.Sign() < 0 || unshared.Cmp(big.NewInt(int64(t.shares))) > 0 {
		return fmt.Sprintf("fee shares sum to %s of %s", t.shared, t.totalFees)
	}
	return ""
}
