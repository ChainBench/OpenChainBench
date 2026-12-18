package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/ethereum/go-ethereum/common"

	"github.com/ChainBench/OpenChainBench/harnesses/kit/atomicfile"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

const (
	stateVersion = 3
	stateMode    = 0o600
)

var ErrVersion = errors.New("state file version mismatch")

type Row struct {
	fold.ChainDay
	TraderIDs []uint32 `json:"traderIds"`
}

type ChainState struct {
	Seeded        bool                      `json:"seeded"`
	FrozenThrough utcday.Day                `json:"frozenThrough"`
	Carry         fold.Carry                `json:"carry"`
	Collaterals   map[uint8]fold.Collateral `json:"collaterals"`
	Rows          map[string]Row            `json:"rows"`
	GnsSupply     *big.Int                  `json:"gnsSupply,omitempty"`
	OpenDayStart  uint64                    `json:"openDayStart,omitempty"`
}

type state struct {
	Version    int                                `json:"version"`
	Traders    map[string]uint32                  `json:"traders"`
	NextTrader uint32                             `json:"nextTrader"`
	Chains     map[snapshot.ChainSlug]*ChainState `json:"chains"`
}

type Store struct {
	path string

	mu sync.Mutex
	st state
}

func Open(path string) (*Store, error) {
	s := &Store{path: path, st: state{
		Version: stateVersion,
		Traders: map[string]uint32{},
		Chains:  map[snapshot.ChainSlug]*ChainState{},
	}}
	b, err := os.ReadFile(filepath.Clean(path))
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read state %s: %w", path, err)
	}
	if err := json.Unmarshal(b, &s.st); err != nil {
		return nil, fmt.Errorf("parse state %s: %w", path, err)
	}
	if s.st.Version != stateVersion {
		return nil, fmt.Errorf("%w: %d", ErrVersion, s.st.Version)
	}
	return s, nil
}

func (s *Store) Chain(slug snapshot.ChainSlug) ChainState {
	s.mu.Lock()
	defer s.mu.Unlock()
	cs := s.chain(slug)
	return ChainState{
		Seeded:        cs.Seeded,
		FrozenThrough: cs.FrozenThrough,
		Carry:         cs.Carry,
		Collaterals:   copyCollaterals(cs.Collaterals),
		GnsSupply:     copyInt(cs.GnsSupply),
		OpenDayStart:  cs.OpenDayStart,
	}
}

func (s *Store) SetCollaterals(slug snapshot.ChainSlug, collaterals map[uint8]fold.Collateral) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.chain(slug).Collaterals = copyCollaterals(collaterals)
}

func (s *Store) SetGnsSupply(slug snapshot.ChainSlug, supply *big.Int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.chain(slug).GnsSupply = copyInt(supply)
}

func (s *Store) BookSupplyDrift(slug snapshot.ChainSlug, drift, supply *big.Int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cs := s.chain(slug)
	key := cs.FrozenThrough.String()
	row := cs.Rows[key]
	gns, err := row.Gns.WithDrift(drift)
	if err != nil {
		return fmt.Errorf("%s %s supply drift: %w", slug, key, err)
	}
	row.Gns = gns
	cs.Rows[key] = row
	cs.GnsSupply = copyInt(supply)
	return nil
}

func (s *Store) Seed(slug snapshot.ChainSlug, carry fold.Carry) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cs := s.chain(slug)
	cs.Carry = carry
	cs.Seeded = true
}

func (s *Store) Freeze(
	slug snapshot.ChainSlug,
	row fold.ChainDay,
	carry fold.Carry,
	nextDayStart uint64,
) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cs := s.chain(slug)
	if !cs.FrozenThrough.IsZero() && !row.Day.Equal(cs.FrozenThrough.Next()) {
		return fmt.Errorf(
			"freeze %s %s after %s: days must follow each other",
			slug,
			row.Day,
			cs.FrozenThrough,
		)
	}
	cs.Rows[row.Day.String()] = Row{ChainDay: row, TraderIDs: s.traderIDs(row.Traders)}
	cs.FrozenThrough = row.Day
	cs.Carry = carry
	cs.OpenDayStart = nextDayStart
	if cs.GnsSupply != nil && row.Gns.Net != nil {
		cs.GnsSupply = new(big.Int).Add(cs.GnsSupply, row.Gns.Net)
	}
	return nil
}

func (s *Store) Save() error {
	s.mu.Lock()
	body, err := json.Marshal(s.st)
	s.mu.Unlock()
	if err != nil {
		return fmt.Errorf("encode state: %w", err)
	}
	return atomicfile.Write(s.path, body, stateMode)
}

type Snapshot struct {
	Chains map[snapshot.ChainSlug]ChainSnapshot
}

type ChainSnapshot struct {
	FrozenThrough utcday.Day
	Collaterals   map[uint8]fold.Collateral
	Rows          map[string]Row
	GnsSupply     *big.Int
}

func (s *Store) Snapshot() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := Snapshot{Chains: map[snapshot.ChainSlug]ChainSnapshot{}}
	for slug, cs := range s.st.Chains {
		rows := make(map[string]Row, len(cs.Rows))
		for k, v := range cs.Rows {
			rows[k] = v
		}
		out.Chains[slug] = ChainSnapshot{
			FrozenThrough: cs.FrozenThrough,
			Collaterals:   copyCollaterals(cs.Collaterals),
			Rows:          rows,
			GnsSupply:     copyInt(cs.GnsSupply),
		}
	}
	return out
}

func (s *Store) chain(slug snapshot.ChainSlug) *ChainState {
	cs, ok := s.st.Chains[slug]
	if !ok {
		cs = &ChainState{Carry: fold.NewCarry(), Rows: map[string]Row{}}
		s.st.Chains[slug] = cs
	}
	if cs.Rows == nil {
		cs.Rows = map[string]Row{}
	}
	return cs
}

func (s *Store) traderIDs(addresses []common.Address) []uint32 {
	ids := make([]uint32, len(addresses))
	for i, a := range addresses {
		key := strings.ToLower(a.Hex())
		id, ok := s.st.Traders[key]
		if !ok {
			id = s.st.NextTrader
			s.st.Traders[key] = id
			s.st.NextTrader++
		}
		ids[i] = id
	}
	return ids
}

func copyInt(v *big.Int) *big.Int {
	if v == nil {
		return nil
	}
	return new(big.Int).Set(v)
}

func copyCollaterals(in map[uint8]fold.Collateral) map[uint8]fold.Collateral {
	out := make(map[uint8]fold.Collateral, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}
