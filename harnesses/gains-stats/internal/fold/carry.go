package fold

import (
	"encoding/json"
	"math/big"
	"sort"
)

type OiKey struct {
	Collateral uint8
	Pair       uint16
}

type OiSides struct {
	Long  *big.Int
	Short *big.Int
}

type Carry struct {
	Oi     map[OiKey]OiSides
	Prices map[uint8]*big.Int
}

func NewCarry() Carry {
	return Carry{Oi: map[OiKey]OiSides{}, Prices: map[uint8]*big.Int{}}
}

func (c Carry) clone() Carry {
	out := NewCarry()
	for k, v := range c.Oi {
		out.Oi[k] = v
	}
	for k, v := range c.Prices {
		out.Prices[k] = v
	}
	return out
}

func (c Carry) openInterest() (map[uint8]*big.Int, map[uint8]*big.Int) {
	longs, shorts := map[uint8]*big.Int{}, map[uint8]*big.Int{}
	for k, sides := range c.Oi {
		addTo(longs, k.Collateral, sides.Long)
		addTo(shorts, k.Collateral, sides.Short)
	}
	return longs, shorts
}

type oiEntry struct {
	Collateral uint8    `json:"c"`
	Pair       uint16   `json:"p"`
	Long       *big.Int `json:"l"`
	Short      *big.Int `json:"s"`
}

type carryJSON struct {
	Oi     []oiEntry          `json:"oi"`
	Prices map[uint8]*big.Int `json:"prices"`
}

func (c Carry) MarshalJSON() ([]byte, error) {
	entries := make([]oiEntry, 0, len(c.Oi))
	for k, v := range c.Oi {
		entries = append(
			entries,
			oiEntry{Collateral: k.Collateral, Pair: k.Pair, Long: v.Long, Short: v.Short},
		)
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Collateral != entries[j].Collateral {
			return entries[i].Collateral < entries[j].Collateral
		}
		return entries[i].Pair < entries[j].Pair
	})
	return json.Marshal(carryJSON{Oi: entries, Prices: c.Prices})
}

func (c *Carry) UnmarshalJSON(b []byte) error {
	var raw carryJSON
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	out := NewCarry()
	for _, e := range raw.Oi {
		out.Oi[OiKey{Collateral: e.Collateral, Pair: e.Pair}] = OiSides{
			Long:  e.Long,
			Short: e.Short,
		}
	}
	for k, v := range raw.Prices {
		out.Prices[k] = v
	}
	*c = out
	return nil
}
