package app

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"

	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/chain"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/fold"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/gains"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/health"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/history"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/publish"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/rpc"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/snapshot"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/store"
	"github.com/ChainBench/OpenChainBench/harnesses/gains-stats/internal/utcday"
)

const (
	reorgMargin = 2 * time.Hour
	saveEvery   = 30
)

type Source interface {
	Head(ctx context.Context) (rpc.Header, error)
	HeaderAt(ctx context.Context, n uint64) (rpc.Header, error)
	FirstBlockAtOrAfter(ctx context.Context, t time.Time, lo, hi rpc.Header) (rpc.Header, error)
	Logs(
		ctx context.Context,
		from, to uint64,
		addresses []common.Address,
		topics []common.Hash,
	) ([]types.Log, error)
	Call(ctx context.Context, to common.Address, data []byte) ([]byte, error)
}

type App struct {
	chains    []chain.Chain
	sources   map[snapshot.ChainSlug]Source
	store     *store.Store
	publisher *publish.Publisher
	metrics   *health.Metrics
	log       *slog.Logger
	now       func() time.Time
	decoder   *gains.Decoder
}

func New(
	chains []chain.Chain,
	sources map[snapshot.ChainSlug]Source,
	st *store.Store,
	pub *publish.Publisher,
	metrics *health.Metrics,
	log *slog.Logger,
	now func() time.Time,
) *App {
	return &App{
		chains:    chains,
		sources:   sources,
		store:     st,
		publisher: pub,
		metrics:   metrics,
		log:       log,
		now:       now,
		decoder:   gains.NewDecoder(),
	}
}

func (a *App) Run(ctx context.Context, every time.Duration) error {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		if err := a.Sweep(ctx); err != nil {
			a.log.Error("sweep", "err", err)
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}

func (a *App) Sweep(ctx context.Context) error {
	var wg sync.WaitGroup
	for _, c := range a.chains {
		wg.Go(func() {
			if err := a.sweepChain(ctx, c, a.sources[c.Slug]); err != nil {
				a.metrics.SweepError(c.Slug)
				a.log.Error("chain sweep", "chain", c.Slug, "err", err)
			}
		})
	}
	wg.Wait()
	if err := a.store.Save(); err != nil {
		return err
	}
	h, ok := history.Project(a.chains, a.store.Snapshot(), a.now())
	if !ok {
		return nil
	}
	if err := a.publisher.Publish(h); err != nil {
		return err
	}
	through, err := utcday.Parse(h.CompleteThrough)
	if err != nil {
		return err
	}
	a.metrics.Published(a.now(), through.End())
	return nil
}

func (a *App) sweepChain(ctx context.Context, c chain.Chain, src Source) error {
	head, err := src.Head(ctx)
	if err != nil {
		return err
	}
	collaterals, err := a.collaterals(ctx, c, src)
	if err != nil {
		return err
	}
	st := a.store.Chain(c.Slug)
	if !st.Seeded {
		seeded, err := seedOiBeforeV10(ctx, c, src, collaterals)
		if err != nil {
			return fmt.Errorf("%s seed: %w", c.Slug, err)
		}
		a.store.Seed(c.Slug, seeded)
		st.Carry = seeded
	}
	day := c.FirstDay
	if !st.FrozenThrough.IsZero() {
		day = st.FrozenThrough.Next()
	}
	if !closed(day, head) {
		return nil
	}
	start, err := dayStart(ctx, src, day, head)
	if err != nil {
		return err
	}
	sw := chainSweep{chain: c, src: src, collaterals: collaterals, decoder: a.decoder}
	carry := st.Carry
	for folded := 1; closed(day, head); folded++ {
		end, err := src.FirstBlockAtOrAfter(ctx, day.End(), start, head)
		if err != nil {
			return err
		}
		row, next, err := sw.foldDay(ctx, day, start.Number, end.Number, carry)
		if err != nil {
			return fmt.Errorf("%s %s: %w", c.Slug, day, err)
		}
		if err := a.store.Freeze(c.Slug, row, next); err != nil {
			return err
		}
		a.metrics.FrozenThrough(c.Slug, day.End())
		if folded%saveEvery == 0 {
			if err := a.store.Save(); err != nil {
				return err
			}
		}
		carry, start, day = next, end, day.Next()
	}
	return nil
}

func (a *App) collaterals(
	ctx context.Context,
	c chain.Chain,
	src Source,
) (map[uint8]fold.Collateral, error) {
	infos, err := gains.Collaterals(ctx, src, c.Diamond)
	if err != nil {
		return nil, fmt.Errorf("%s collaterals: %w", c.Slug, err)
	}
	out := make(map[uint8]fold.Collateral, len(infos))
	for _, info := range infos {
		out[info.Index] = fold.Collateral{
			Symbol:    info.Symbol,
			Precision: info.Precision,
			Stable:    fold.IsStable(info.Symbol),
		}
	}
	a.store.SetCollaterals(c.Slug, out)
	return out, nil
}

func dayStart(
	ctx context.Context,
	src Source,
	day utcday.Day,
	head rpc.Header,
) (rpc.Header, error) {
	first, err := src.HeaderAt(ctx, 1)
	if err != nil {
		return rpc.Header{}, err
	}
	return src.FirstBlockAtOrAfter(ctx, day.Start(), first, head)
}

type chainSweep struct {
	chain       chain.Chain
	src         Source
	collaterals map[uint8]fold.Collateral
	decoder     *gains.Decoder
}

func (sw chainSweep) foldDay(
	ctx context.Context,
	day utcday.Day,
	from, end uint64,
	carry fold.Carry,
) (fold.ChainDay, fold.Carry, error) {
	var logs []types.Log
	if end > from {
		var err error
		addresses := []common.Address{sw.chain.Diamond}
		logs, err = sw.src.Logs(ctx, from, end-1, addresses, sw.decoder.Topics())
		if err != nil {
			return fold.ChainDay{}, fold.Carry{}, err
		}
	}
	events := make([]gains.Event, 0, len(logs))
	for _, lg := range logs {
		if lg.Removed {
			continue
		}
		ev, err := sw.decoder.Decode(lg)
		if err != nil {
			return fold.ChainDay{}, fold.Carry{}, fmt.Errorf(
				"block %d log %d: %w", lg.BlockNumber, lg.Index, err)
		}
		events = append(events, ev)
	}
	if err := gains.Verify(events); err != nil {
		return fold.ChainDay{}, fold.Carry{}, err
	}
	return fold.Day(day, sw.collaterals, carry, events)
}

func closed(day utcday.Day, head rpc.Header) bool {
	return !head.Time.Before(day.End().Add(reorgMargin))
}
