package venue

import (
	"context"
	"math"
	"net/http"
	"net/url"

	"github.com/mobula/perp-markets/internal/snapshot"
)

const (
	jupiterUSDScale = 1e6
	jupiterPercent  = 100
)

type jupiterCustody struct {
	base     string
	mint     string
	decimals int
}

func jupiterCustodies() []jupiterCustody {
	return []jupiterCustody{
		{base: "SOL", mint: "So11111111111111111111111111111111111111112", decimals: 9},
		{base: "ETH", mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", decimals: 8},
		{base: "BTC", mint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", decimals: 8},
	}
}

type Jupiter struct {
	client  *http.Client
	baseURL string
}

func NewJupiter(client *http.Client, baseURL string) *Jupiter {
	return &Jupiter{client: client, baseURL: baseURL}
}

func (*Jupiter) Name() string { return "jupiter" }

func (*Jupiter) Kind() snapshot.VenueKind { return snapshot.VenueKindDex }

type jupiterPool struct {
	Custodies []struct {
		Mint             string `json:"mint"`
		Locked           string `json:"locked"`
		GlobalShortSizes string `json:"globalShortSizes"`
	} `json:"custodies"`
}

type jupiterMarketStats struct {
	Price  string `json:"price"`
	Volume string `json:"volume"`
}

type jupiterPoolInfo struct {
	LongBorrowRatePercent  string `json:"longBorrowRatePercent"`
	ShortBorrowRatePercent string `json:"shortBorrowRatePercent"`
}

type jupiterReads struct {
	custody jupiterCustody
	locked  string
	shorts  string
	stats   jupiterMarketStats
	borrow  jupiterPoolInfo
}

func (j *Jupiter) Markets(ctx context.Context) ([]snapshot.Market, error) {
	var pool jupiterPool
	if err := getJSON(ctx, j.client, j.baseURL+"/jlp-info", &pool); err != nil {
		return nil, err
	}
	custodies := jupiterCustodies()
	markets := make([]snapshot.Market, 0, len(custodies))
	for _, c := range custodies {
		r, err := j.read(ctx, pool, c)
		if err != nil {
			return nil, err
		}
		m, ok, err := j.market(r)
		if err != nil {
			return nil, err
		}
		if ok {
			markets = append(markets, m)
		}
	}
	return markets, nil
}

func (j *Jupiter) read(
	ctx context.Context,
	pool jupiterPool,
	c jupiterCustody,
) (jupiterReads, error) {
	r := jupiterReads{custody: c}
	found := false
	for _, pc := range pool.Custodies {
		if pc.Mint == c.mint {
			r.locked, r.shorts, found = pc.Locked, pc.GlobalShortSizes, true
		}
	}
	if !found {
		return jupiterReads{}, decodeError("jlp-info: no custody for %s (%s)", c.base, c.mint)
	}
	query := "?" + url.Values{"mint": {c.mint}}.Encode()
	if err := getJSON(ctx, j.client, j.baseURL+"/market-stats"+query, &r.stats); err != nil {
		return jupiterReads{}, err
	}
	if err := getJSON(ctx, j.client, j.baseURL+"/pool-info"+query, &r.borrow); err != nil {
		return jupiterReads{}, err
	}
	return r, nil
}

func (j *Jupiter) market(r jupiterReads) (snapshot.Market, bool, error) {
	n := numbers{venueSymbol: r.custody.base}
	mark := n.required("price", r.stats.Price)
	volume := nonNegative(n.optional("volume", r.stats.Volume))
	lockedTokens := n.required("locked", r.locked) / math.Pow10(r.custody.decimals)
	shortUsd := n.required("globalShortSizes", r.shorts) / jupiterUSDScale
	longBorrow := n.required("longBorrowRatePercent", r.borrow.LongBorrowRatePercent)
	shortBorrow := n.required("shortBorrowRatePercent", r.borrow.ShortBorrowRatePercent)
	if n.err != nil {
		return snapshot.Market{}, false, n.err
	}
	split, err := openInterestSplit(r.custody.base, lockedTokens*mark, shortUsd)
	if err != nil {
		return snapshot.Market{}, false, err
	}
	l := listing{venue: j.Name(), venueSymbol: r.custody.base, base: r.custody.base}
	m, ok := newMarket(l, contractPrices{mark: mark})
	if !ok {
		return snapshot.Market{}, false, nil
	}
	m.OpenInterestSplit = split
	m.Volume24HUsd = volume
	m.Carry = hourlyCarry(
		longBorrow/jupiterPercent,
		shortBorrow/jupiterPercent,
	)
	return m, true, nil
}
