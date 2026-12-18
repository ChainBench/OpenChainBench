package app

import (
	"context"
	"fmt"
	"log/slog"
	"math/big"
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
		topics [][]common.Hash,
	) ([]types.Log, error)
	Call(ctx context.Context, to common.Address, data []byte) ([]byte, error)
	CallAt(ctx context.Context, to common.Address, data []byte, block uint64) ([]byte, error)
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
	h, gaps, ok := history.Project(a.chains, a.store.Snapshot(), a.now())
	for _, gap := range gaps {
		a.metrics.SweepError(gap.Chain)
		a.log.Error("gains supply days left out", "chain", gap.Chain, "err", gap.Err)
	}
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
	sw, err := a.newChainSweep(ctx, c, src)
	if err != nil {
		return err
	}
	st := a.store.Chain(c.Slug)
	if !st.Seeded {
		seeded, err := seedOiBeforeV10(ctx, c, src, sw.collaterals)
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
	unanchored := sw.contracts.HasGns() && st.GnsSupply == nil &&
		!head.Time.Before(day.Start().Add(reorgMargin))
	if !closed(day, head) && !unanchored {
		return nil
	}
	start, err := dayStart(ctx, src, day, head, st.OpenDayStart)
	if err != nil {
		return err
	}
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
		if err := a.store.Freeze(c.Slug, row, next, end.Number); err != nil {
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
	return a.anchorSupply(ctx, sw, start, head)
}

func (a *App) anchorSupply(ctx context.Context, sw chainSweep, openFrom, head rpc.Header) error {
	if !sw.contracts.HasGns() {
		return nil
	}
	confirmed, err := sw.src.FirstBlockAtOrAfter(ctx, head.Time.Add(-reorgMargin), openFrom, head)
	if err != nil {
		return err
	}
	anchor, err := sw.supplyBefore(ctx, openFrom.Number, confirmed.Number)
	if err != nil {
		return err
	}
	slug := sw.chain.Slug
	folded := a.store.Chain(slug).GnsSupply
	if folded == nil {
		a.store.SetGnsSupply(slug, anchor)
		return nil
	}
	drift := new(big.Int).Sub(anchor, folded)
	if drift.Sign() == 0 {
		return nil
	}
	a.metrics.SupplyDrift(slug)
	a.log.Error("gains supply drift", "chain", slug, "folded", folded, "read", anchor)
	return a.store.BookSupplyDrift(slug, drift, anchor)
}

func (a *App) newChainSweep(ctx context.Context, c chain.Chain, src Source) (chainSweep, error) {
	infos, err := gains.Collaterals(ctx, src, c.Diamond)
	if err != nil {
		return chainSweep{}, fmt.Errorf("%s collaterals: %w", c.Slug, err)
	}
	contracts, err := gains.ResolveContracts(ctx, src, c.Diamond, c.Bridge, infos)
	if err != nil {
		return chainSweep{}, fmt.Errorf("%s contracts: %w", c.Slug, err)
	}
	collaterals := make(map[uint8]fold.Collateral, len(infos))
	for _, info := range infos {
		collaterals[info.Index] = fold.Collateral{
			Symbol:    info.Symbol,
			Precision: info.Precision,
			Stable:    fold.IsStable(info.Symbol),
		}
	}
	a.store.SetCollaterals(c.Slug, collaterals)
	return chainSweep{
		chain:       c,
		src:         src,
		collaterals: collaterals,
		contracts:   contracts,
		decoder:     a.decoder,
	}, nil
}

func dayStart(
	ctx context.Context,
	src Source,
	day utcday.Day,
	head rpc.Header,
	known uint64,
) (rpc.Header, error) {
	lo, err := src.HeaderAt(ctx, max(known, 1))
	if err != nil {
		return rpc.Header{}, err
	}
	return src.FirstBlockAtOrAfter(ctx, day.Start(), lo, head)
}

func closed(day utcday.Day, head rpc.Header) bool {
	return !head.Time.Before(day.End().Add(reorgMargin))
}
