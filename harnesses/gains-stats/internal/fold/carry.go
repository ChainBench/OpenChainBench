package fold

import (
	"encoding/json"
	"maps"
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
	Oi          map[OiKey]OiSides
	OiBeforeV10 map[OiKey]OiSides
	Prices      map[uint8]*big.Int
}

func NewCarry() Carry {
	return Carry{
		Oi:          map[OiKey]OiSides{},
		OiBeforeV10: map[OiKey]OiSides{},
		Prices:      map[uint8]*big.Int{},
	}
}

func (c Carry) clone() Carry {
	out := NewCarry()
	maps.Copy(out.Oi, c.Oi)
	maps.Copy(out.OiBeforeV10, c.OiBeforeV10)
	maps.Copy(out.Prices, c.Prices)
	return out
}

func openInterest(book map[OiKey]OiSides) (map[uint8]*big.Int, map[uint8]*big.Int) {
	longs, shorts := map[uint8]*big.Int{}, map[uint8]*big.Int{}
	for k, sides := range book {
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
	Oi          []oiEntry          `json:"oi"`
	OiBeforeV10 []oiEntry          `json:"oiBeforeV10"`
	Prices      map[uint8]*big.Int `json:"prices"`
}

func (c Carry) MarshalJSON() ([]byte, error) {
	return json.Marshal(carryJSON{
		Oi:          oiEntries(c.Oi),
		OiBeforeV10: oiEntries(c.OiBeforeV10),
		Prices:      c.Prices,
	})
}

func oiEntries(book map[OiKey]OiSides) []oiEntry {
	entries := make([]oiEntry, 0, len(book))
	for k, v := range book {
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
	return entries
}

func (c *Carry) UnmarshalJSON(b []byte) error {
	var raw carryJSON
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	out := NewCarry()
	fillOi(out.Oi, raw.Oi)
	fillOi(out.OiBeforeV10, raw.OiBeforeV10)
	maps.Copy(out.Prices, raw.Prices)
	*c = out
	return nil
}

func fillOi(book map[OiKey]OiSides, entries []oiEntry) {
	for _, e := range entries {
		book[OiKey{Collateral: e.Collateral, Pair: e.Pair}] = OiSides{Long: e.Long, Short: e.Short}
	}
}
