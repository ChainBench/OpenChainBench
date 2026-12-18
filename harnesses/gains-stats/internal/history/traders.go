package history

import (
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

type traderCounter struct {
	seenOnChain map[snapshot.ChainSlug]map[uint32]struct{}
	seen        map[uint32]struct{}
	window      []map[uint32]struct{}
}

func newTraderCounter() *traderCounter {
	return &traderCounter{
		seenOnChain: map[snapshot.ChainSlug]map[uint32]struct{}{},
		seen:        map[uint32]struct{}{},
	}
}

func (t *traderCounter) seeChain(slug snapshot.ChainSlug, ids []uint32) int {
	seen := t.seenOnChain[slug]
	if seen == nil {
		seen = map[uint32]struct{}{}
		t.seenOnChain[slug] = seen
	}
	fresh := 0
	for _, id := range ids {
		if _, ok := seen[id]; !ok {
			seen[id] = struct{}{}
			fresh++
		}
	}
	return fresh
}

func (t *traderCounter) total(day utcday.Day, ids map[uint32]struct{}) snapshot.TotalDay {
	fresh := 0
	for id := range ids {
		if _, ok := t.seen[id]; !ok {
			t.seen[id] = struct{}{}
			fresh++
		}
	}
	t.window = append(t.window, ids)
	if len(t.window) > month {
		t.window = t.window[len(t.window)-month:]
	}
	return snapshot.TotalDay{
		Day:        day.String(),
		Traders:    len(ids),
		NewTraders: fresh,
		Traders7D:  distinct(t.window, week),
		Traders30D: distinct(t.window, month),
	}
}

func distinct(window []map[uint32]struct{}, days int) int {
	start := max(len(window)-days, 0)
	union := map[uint32]struct{}{}
	for _, ids := range window[start:] {
		for id := range ids {
			union[id] = struct{}{}
		}
	}
	return len(union)
}
